import { UriMatchStrategy } from "@bitwarden/common/models/domain/domain-service";
import { CipherType } from "@bitwarden/common/vault/enums";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";

import { byCurrentPassword, sameSiteLogins } from "./save-matches";

type Website = { uri: string; match?: number };

function login(id: string, username: string, password: string, websites: Website[] = []) {
  return {
    id,
    type: CipherType.Login,
    deletedDate: undefined,
    login: { username, password, uris: websites.map((w) => ({ uri: w.uri, match: w.match })) },
  } as unknown as CipherView;
}

describe("byCurrentPassword", () => {
  const personal = login("personal", "oli", "olive-personal-1");
  const work = login("work", "oli-work", "olive-work-1");

  it("keeps the login whose password is the current one typed", () => {
    expect(byCurrentPassword([personal, work], "olive-work-1", "olive-work-2")).toEqual([work]);
  });

  it("keeps them all when none has it, there's no new password, or there's one login", () => {
    expect(byCurrentPassword([personal, work], "something-else", "olive-work-2")).toEqual([
      personal,
      work,
    ]);
    expect(byCurrentPassword([personal, work], "olive-work-1", null)).toEqual([personal, work]);
    expect(byCurrentPassword([personal], "olive-work-1", "olive-work-2")).toEqual([personal]);
  });
});

describe("sameSiteLogins", () => {
  it("finds a login for the site's base domain and the username, whatever its match setting", () => {
    const hostOnly = login("spruce", "Sky", "spruce-old-1", [
      { uri: "https://www.spruce-school.test", match: UriMatchStrategy.Host },
    ]);
    const exact = login("spruce-exact", "sky", "spruce-old-1", [
      { uri: "https://www.spruce-school.test/login", match: UriMatchStrategy.Exact },
    ]);

    expect(sameSiteLogins([hostOnly, exact], "spruce-school.test", "sky")).toEqual([hostOnly, exact]);
  });

  it("leaves out other usernames, other sites, websites set never to match, deleted logins, and other item types", () => {
    const site = [{ uri: "https://www.spruce-school.test" }];
    const deleted = login("deleted", "sky", "x", site);
    (deleted as { deletedDate?: Date }).deletedDate = new Date();
    const note = { ...login("note", "sky", "x", site), type: CipherType.SecureNote } as CipherView;

    expect(
      sameSiteLogins(
        [
          login("other-user", "sam", "x", site),
          login("other-site", "sky", "x", [{ uri: "https://spruce-school.example" }]),
          login("never", "sky", "x", [
            { uri: "https://www.spruce-school.test", match: UriMatchStrategy.Never },
          ]),
          deleted,
          note,
        ],
        "spruce-school.test",
        "sky",
      ),
    ).toEqual([]);
  });

  it("finds nothing without a username", () => {
    const blank = login("blank", "", "x", [{ uri: "https://www.spruce-school.test" }]);

    expect(sameSiteLogins([blank], "spruce-school.test", "")).toEqual([]);
  });
});
