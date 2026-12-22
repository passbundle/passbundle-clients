import { CipherType } from "@bitwarden/common/vault/enums";
import { PersonalSide, WorkSide } from "@bitwarden/common/vault/keykeeper/work-or-personal";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import { FolderView } from "@bitwarden/common/vault/models/view/folder.view";
import { LoginUriView } from "@bitwarden/common/vault/models/view/login-uri.view";
import { LoginView } from "@bitwarden/common/vault/models/view/login.view";
import { SecureNoteView } from "@bitwarden/common/vault/models/view/secure-note.view";

import { ImportResult } from "../../models/import-result";

import {
  decide,
  notReadyText,
  outcomeLines,
  pickItems,
  siteName,
  SortedOutcome,
  splitImport,
  unlockText,
  weakAndReused,
} from "./work-personal-import";

function login(uri: string, username: string, password = "pw"): CipherView {
  const cipher = new CipherView();
  cipher.type = CipherType.Login;
  cipher.name = uri;
  cipher.login = new LoginView();
  cipher.login.username = username;
  cipher.login.password = password;
  const loginUri = new LoginUriView();
  loginUri.uri = uri;
  cipher.login.uris = [loginUri];
  return cipher;
}

function note(name: string): CipherView {
  const cipher = new CipherView();
  cipher.type = CipherType.SecureNote;
  cipher.name = name;
  cipher.secureNote = new SecureNoteView();
  return cipher;
}

// The messy Chrome profile from DESIGN.md, "Trying it by hand".
const work: WorkSide = {
  orgDomains: ["harbor-dental.example"],
  workSites: ["intuit.com", "dentalsupply.example"],
  sharedWebsites: ["https://qbo.intuit.com/app/homepage"],
  email: "ana@harbor-dental.example",
  usernames: [],
};
const personal: PersonalSide = { email: "ana.lopez@gmail.com", usernames: ["analopez88"] };

describe("Sorting an import into work and personal", () => {
  const profile = [
    login("https://portal.harbor-dental.example/", "ana@harbor-dental.example"),
    login("https://login.microsoftonline.com/", "ana@harbor-dental.example"),
    login("https://qbo.intuit.com/", "harbor.payroll@gmail.com"),
    login("https://www.dentalsupply.example/", "orders@gmail.com", "Supplies1"),
    login("https://www.chase.com/", "ana.lopez@gmail.com"),
    login("https://www.netflix.com/", "ana.lopez@gmail.com", "netflix1"),
    login("https://www.hulu.com/", "analopez88", "P"),
    login("https://www.disneyplus.com/", "ana.lopez@gmail.com", "P"),
    login("https://www.amazon.com/", "ana@harbor-dental.example"),
    login("https://forum.example.org/", "ana"),
    login("https://portal.harbor-dental.example/", "ana.lopez@gmail.com"),
  ];

  it("puts work ones in work, personal ones in personal, and the rest on the review", () => {
    const split = splitImport(profile, work, personal);

    expect(split.work).toEqual([0, 1, 2, 3, 8]);
    expect(split.personal).toEqual([4, 5, 6, 7]);
    expect(split.review).toEqual([
      { index: 9, site: "forum.example.org", username: "ana", start: "skip" },
      {
        index: 10,
        site: "portal.harbor-dental.example",
        username: "ana.lopez@gmail.com",
        start: "work",
      },
    ]);
  });

  it("sorts the same without a personal account, by what the work account knows", () => {
    const split = splitImport(profile, work, null);

    // Her personal email and her personal account's usernames say nothing
    // without it; a personal provider still does.
    expect(split.personal).toEqual([4, 5, 7]);
    expect(split.review.map((r) => r.index)).toEqual([6, 9, 10]);
  });

  it("asks about what isn't a login, which has nothing to sort by", () => {
    const split = splitImport(
      [note("Office Wi-Fi"), login("https://www.chase.com/", "ana.lopez@gmail.com")],
      work,
      personal,
    );

    expect(split.work).toEqual([]);
    expect(split.review).toEqual([{ index: 0, site: "Office Wi-Fi", username: "", start: "skip" }]);
    expect(split.personal).toEqual([1]);
  });

  it("names a row by its site, or by its name when it has no website", () => {
    const app = login("androidapp://com.example.app", "ana");
    app.name = "Example app";
    expect(siteName(app)).toBe("Example app");
    expect(siteName(login("https://Forum.Example.org/x", "ana"))).toBe("forum.example.org");
  });

  it("goes by the review's answers, in its order, and skips what it skipped", () => {
    const split = splitImport(profile, work, personal);

    expect(decide(split, ["personal", "work"])).toEqual({
      work: [0, 1, 2, 3, 8, 10],
      personal: [4, 5, 6, 7, 9],
      skipped: 0,
    });
    expect(decide(split, ["skip", "skip"]).skipped).toBe(2);
    // A row the answers leave out is skipped, never guessed.
    expect(decide(split, []).skipped).toBe(2);
  });

  it("keeps only the items picked, with their folders and shared folders renumbered", () => {
    const parsed = new ImportResult();
    parsed.success = true;
    parsed.ciphers = [
      login("https://a.example/", "a"),
      login("https://b.example/", "b"),
      login("https://c.example/", "c"),
    ];
    const folderA = new FolderView();
    folderA.name = "A";
    const folderC = new FolderView();
    folderC.name = "C";
    parsed.folders = [folderA, folderC];
    parsed.folderRelationships = [
      [0, 0],
      [2, 1],
    ];

    const picked = pickItems(parsed, [2, 1]);

    expect(picked.ciphers.map((c) => c.login.username)).toEqual(["c", "b"]);
    expect(picked.folders.map((f) => f.name)).toEqual(["C"]);
    expect(picked.folderRelationships).toEqual([[0, 0]]);
    expect(picked.collections).toEqual([]);
    expect(picked.success).toBe(true);
  });

  it("counts weak passwords and passwords reused where they went", () => {
    const score = (password: string) => (password.length < 10 ? 1 : 4);
    const counts = weakAndReused(
      [
        [
          login("https://a.example/", "a", "Supplies1"),
          login("https://b.example/", "b", "a-long-strong-one"),
        ],
        [
          login("https://c.example/", "c", "netflix1"),
          login("https://d.example/", "d", "shared-and-long"),
          login("https://e.example/", "e", "shared-and-long"),
        ],
      ],
      score,
    );

    expect(counts).toEqual({ weak: 2, reused: 2 });
    // A password used once at work and once in the personal account isn't reuse in either.
    expect(
      weakAndReused(
        [
          [login("https://a.example/", "a", "same-long-one")],
          [login("https://b.example/", "b", "same-long-one")],
        ],
        score,
      ).reused,
    ).toBe(0);
    // Where nothing can score a password, weak isn't said.
    expect(weakAndReused([[login("https://a.example/", "a", "x")]], null).weak).toBeNull();
  });
});

describe("What a sorted import says", () => {
  const outcome: SortedOutcome = {
    organizationName: "Harbor Dental",
    source: { browser: "Google Chrome" },
    work: 6,
    differs: 0,
    personal: 5,
    personalEmail: "ana.lopez@gmail.com",
    notImported: 0,
    skipped: 0,
    alreadyThere: 1,
    empty: 0,
    weak: 2,
    reused: 2,
  };

  it("says where each went, and how many to fix, in DESIGN.md's words", () => {
    expect(outcomeLines(outcome)).toEqual([
      "6 went to My items in Harbor Dental.",
      "5 went to your personal account (ana.lopez@gmail.com).",
      "1 was already there.",
      "2 have weak passwords and 2 are reused. Health lists them.",
    ]);
  });

  it("says how many personal logins weren't imported, and where they still are", () => {
    const fromChrome = outcomeLines({ ...outcome, personal: 0, notImported: 5 });
    expect(fromChrome).toContain(
      "5 personal logins weren't imported. They're still in Google Chrome. To bring them in, sign in to your personal account in the PassBundle app or the browser extension and import again.",
    );
    expect(fromChrome.join(" ")).not.toContain("your personal account (");

    const fromFile = outcomeLines({
      ...outcome,
      source: { file: true },
      personal: 0,
      notImported: 1,
    });
    expect(fromFile).toContain(
      "1 personal login wasn't imported. It's still in the file. To bring them in, sign in to your personal account in the PassBundle app or the browser extension and import again.",
    );
  });

  it("says what was skipped, what differs, and what had no password", () => {
    const lines = outcomeLines({ ...outcome, differs: 2, skipped: 1, empty: 3, alreadyThere: 0 });
    expect(lines).toContain("2 differ from a login you already have: compare them in My items.");
    expect(lines).toContain("1 was skipped.");
    expect(lines).toContain("3 had no password and were skipped.");
  });

  it("leaves out what didn't happen", () => {
    const lines = outcomeLines({ ...outcome, personal: 0, alreadyThere: 0, weak: 0, reused: 0 });
    expect(lines).toEqual(["6 went to My items in Harbor Dental."]);
    expect(
      outcomeLines({ ...outcome, work: 0, personal: 0, alreadyThere: 0, weak: 0, reused: 0 }),
    ).toEqual(["Nothing new came in."]);
  });

  it("says the folder isn't ready, and when to unlock the personal account", () => {
    expect(notReadyText("Harbor Dental")).toBe(
      "Your folder in Harbor Dental isn't ready yet. It's made the next time an owner or admin has PassBundle open. Try again later.",
    );
    expect(unlockText("ana.lopez@gmail.com")).toBe(
      "Unlock ana.lopez@gmail.com to bring your personal logins in too.",
    );
  });
});
