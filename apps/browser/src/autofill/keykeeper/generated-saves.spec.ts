import { BehaviorSubject, of } from "rxjs";

import { AuthenticationStatus } from "@bitwarden/common/auth/enums/authentication-status";
import { UriMatchStrategy } from "@bitwarden/common/models/domain/domain-service";
import { Utils } from "@bitwarden/common/platform/misc/utils";
import { UserId } from "@bitwarden/common/types/guid";
import { CipherType } from "@bitwarden/common/vault/enums";
import { readPasswordChangeMarker } from "@bitwarden/common/vault/keykeeper/password-change";
import { unfinishedSignup } from "@bitwarden/common/vault/keykeeper/unfinished-signup";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import { LoginUriView } from "@bitwarden/common/vault/models/view/login-uri.view";
import { LoginView } from "@bitwarden/common/vault/models/view/login.view";

import {
  CONFIRM_AGAIN_MS,
  confirmInTab,
  GENERATED_RECENTLY_MS,
  GeneratedSaves,
} from "./generated-saves";

const now = new Date("2026-12-17T10:00:00.000Z").getTime();
const generated = "Gen3rated-Pass-1";
const tab = { id: 7, url: "https://www.harbor-shop.test/join" } as chrome.tabs.Tab;

function login(
  id: string,
  username: string,
  password: string,
  websites: { uri: string; match?: number }[],
): CipherView {
  const item = new CipherView();
  item.id = id;
  item.type = CipherType.Login;
  item.name = id;
  item.edit = true;
  item.viewPassword = true;
  item.login = new LoginView();
  item.login.username = username;
  item.login.password = password;
  item.login.uris = websites.map((w) => {
    const website = new LoginUriView();
    website.uri = w.uri;
    website.match = w.match as LoginUriView["match"];
    return website;
  });
  return item;
}

/** A vault in memory, saving as the server would: what's sent, with an id. */
function vault(items: CipherView[] = []) {
  let next = 1;
  const saved: { draft: CipherView; original?: CipherView }[] = [];
  return {
    items,
    saved,
    getAllDecrypted: jest.fn(async () => items),
    getAllDecryptedForUrl: jest.fn(async (url: string) =>
      items.filter((item) =>
        item.login.uris.some(
          (u) =>
            u.match !== UriMatchStrategy.Host &&
            u.match !== UriMatchStrategy.Never &&
            Utils.getDomain(u.uri) === Utils.getDomain(url),
        ),
      ),
    ),
    createWithServer: jest.fn(async (draft: CipherView) => {
      draft.id = `new-${next++}`;
      items.push(draft);
      saved.push({ draft });
      return draft;
    }),
    updateWithServer: jest.fn(async (draft: CipherView, _userId: UserId, original?: CipherView) => {
      const index = items.findIndex((item) => item.id === draft.id);
      items[index] = draft;
      saved.push({ draft, original });
      return draft;
    }),
  };
}

function setUp(items: CipherView[] = [], history = [{ credential: generated, ago: 60_000 }]) {
  const cipherService = vault(items);
  const status$ = new BehaviorSubject(AuthenticationStatus.Unlocked);
  const confirmSaved = jest.fn(async () => {});
  const saves = new GeneratedSaves({
    accountService: { activeAccount$: of({ id: "user-1" as UserId } as never) },
    authService: { activeAccountStatus$: status$ },
    cipherService: cipherService as never,
    generatorHistory: () => ({
      credentials$: () =>
        of(
          history.map((h) => ({ credential: h.credential, generationDate: new Date(now - h.ago) })),
        ),
    }),
    confirmSaved,
    logService: { error: jest.fn() },
    now: () => now,
  });
  return { saves, cipherService, status$, confirmSaved };
}

const signUp = (username: string, newPassword = generated) => ({
  uri: "https://www.harbor-shop.test/join",
  username,
  password: "",
  newPassword,
});

describe("GeneratedSaves", () => {
  describe("a sign-up page", () => {
    it("saves a generated password at once, as a new login for the site with the note", async () => {
      const { saves, cipherService } = setUp();

      await saves.entered(tab, signUp("hal@harbor-shop.test"));

      expect(cipherService.items).toHaveLength(1);
      const item = cipherService.items[0];
      expect(item.name).toBe("harbor-shop.test");
      expect(item.login.uris.map((u) => u.uri)).toEqual(["https://www.harbor-shop.test/join"]);
      expect(item.login.username).toBe("hal@harbor-shop.test");
      expect(item.login.password).toBe(generated);
      expect(unfinishedSignup(item)?.state).toBe("pending");
    });

    it("never saves a password the generator didn't make, or made long ago", async () => {
      const { saves, cipherService } = setUp([], [
        { credential: generated, ago: GENERATED_RECENTLY_MS + 1 },
      ]);

      await saves.entered(tab, signUp("hal", "typed-by-hand-1"));
      await saves.entered(tab, signUp("hal"));

      expect(cipherService.items).toHaveLength(0);
    });

    it("saves nothing while the vault is locked", async () => {
      const { saves, cipherService, status$ } = setUp();
      status$.next(AuthenticationStatus.Locked);

      await saves.entered(tab, signUp("hal"));

      expect(cipherService.items).toHaveLength(0);
    });

    it("gives the username typed after it to the same login, never a second one", async () => {
      const { saves, cipherService } = setUp();

      await Promise.all([
        saves.entered(tab, signUp("")),
        saves.entered(tab, signUp("")),
        saves.entered(tab, signUp("hal@harbor-shop.test")),
      ]);

      expect(cipherService.items).toHaveLength(1);
      expect(cipherService.items[0].login.username).toBe("hal@harbor-shop.test");
      expect(unfinishedSignup(cipherService.items[0])).not.toBeNull();
    });

    it("puts it on a login already saved for the site and that username, never a second one", async () => {
      const saved = login("Harbor Shop", "hal", "old-pass-1", [
        { uri: "https://shop.harbor-shop.test", match: UriMatchStrategy.Host },
      ]);
      const { saves, cipherService } = setUp([saved]);

      await saves.entered(tab, signUp("hal"));

      expect(cipherService.items).toHaveLength(1);
      expect(cipherService.items[0].login.password).toBe(generated);
      expect(cipherService.saved[0].original).toBe(saved);
    });

    it("takes the note off and confirms when the form is sent and the site takes it", async () => {
      const { saves, cipherService, confirmSaved } = setUp();
      await saves.entered(tab, signUp(""));

      const result = await saves.submitted(tab, signUp("hal@harbor-shop.test"), async () => false);

      expect(result).toBe("confirmed");
      const item = cipherService.items[0];
      expect(unfinishedSignup(item)).toBeNull();
      expect(item.login.username).toBe("hal@harbor-shop.test");
      expect(confirmSaved).toHaveBeenCalledWith("harbor-shop.test", item.id, tab);
    });

    it("keeps the login, with the note saying so, when the site turns the form down", async () => {
      const { saves, cipherService, confirmSaved } = setUp();
      await saves.entered(tab, signUp("hal"));

      const result = await saves.submitted(tab, signUp("hal"), async () => true);

      expect(result).toBe("refused");
      expect(cipherService.items).toHaveLength(1);
      expect(unfinishedSignup(cipherService.items[0])?.state).toBe("refused");
      expect(confirmSaved).not.toHaveBeenCalled();
    });

    it("keeps the login and its note when the page is left without sending", async () => {
      const { saves, cipherService } = setUp();
      await saves.entered(tab, signUp("hal"));

      saves.forget(tab.id!);

      expect(await saves.submitted(tab, signUp("hal"), async () => false)).toBeNull();
      expect(unfinishedSignup(cipherService.items[0])?.state).toBe("pending");
    });

    it("leaves a submission with another password to the save prompt", async () => {
      const { saves } = setUp();
      await saves.entered(tab, signUp("hal"));

      expect(
        await saves.submitted(tab, signUp("hal", "typed-instead-1"), async () => false),
      ).toBeNull();
    });
  });

  describe("a change-password page", () => {
    const change = (current: string) => ({
      uri: "https://account.harbor-shop.test/password",
      username: "",
      password: current,
      newPassword: generated,
    });

    it("puts it on the login whose password is the current one, with the old one kept and the change's marker", async () => {
      const personal = login("Personal", "oli", "olive-personal-1", [
        { uri: "https://account.harbor-shop.test" },
      ]);
      const work = login("Work", "oli-work", "olive-work-1", [
        { uri: "https://account.harbor-shop.test" },
      ]);
      const { saves, cipherService, confirmSaved } = setUp([personal, work]);

      await saves.entered(tab, change("olive-work-1"));

      expect(cipherService.items).toHaveLength(2);
      const [{ draft, original }] = cipherService.saved;
      expect(original).toBe(work);
      expect(draft.login.password).toBe(generated);
      expect(readPasswordChangeMarker(draft)?.state).toBe("pending");

      expect(await saves.submitted(tab, change("olive-work-1"), async () => false)).toBe(
        "confirmed",
      );
      expect(readPasswordChangeMarker(cipherService.items[1])).toBeNull();
      expect(confirmSaved).toHaveBeenCalledWith("Work", "Work", tab);
    });

    it("saves nothing at once when nothing says which of the site's logins it's for", async () => {
      const { saves, cipherService } = setUp([
        login("One", "a", "pass-a", [{ uri: "https://account.harbor-shop.test" }]),
        login("Two", "b", "pass-b", [{ uri: "https://account.harbor-shop.test" }]),
      ]);

      await saves.entered(tab, change("neither"));

      expect(cipherService.saved).toHaveLength(0);
    });
  });

  it("shows the confirmation now and again soon after, for a page still getting the extension's scripts", () => {
    jest.useFakeTimers();
    const show = jest.fn(async () => {});

    confirmInTab(show, jest.fn());
    jest.advanceTimersByTime(CONFIRM_AGAIN_MS[CONFIRM_AGAIN_MS.length - 1]);

    expect(show).toHaveBeenCalledTimes(3);
    jest.useRealTimers();
  });
});
