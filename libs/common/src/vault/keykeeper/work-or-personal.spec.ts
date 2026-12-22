// Keykeeper: the work-or-personal rule answers every one of the shared test
// vectors (the meta repo's docs/vectors/work-or-personal-v1.json, copied here
// as work-or-personal-v1.vectors.json), which the apps' core answers too
// (passbundle-apps, core/src/work_or_personal.rs). DESIGN.md, "Work and
// personal", "One classifier".

import {
  PERSONAL_PROVIDERS,
  nudgeSite,
  reviewStart,
  sortLogin,
  websiteHost,
  workOrPersonal,
} from "./work-or-personal";
import * as vectors from "./work-or-personal-v1.vectors.json";

type VectorCase = (typeof vectors.cases)[number];

function answer(c: VectorCase) {
  return workOrPersonal(
    c.login,
    {
      orgDomains: c.work.orgDomains,
      workSites: c.work.workSites,
      sharedWebsites: c.work.sharedWebsites,
      email: c.work.email,
      usernames: c.work.usernames,
    },
    c.personal == null ? null : { email: c.personal.email, usernames: c.personal.usernames },
  );
}

describe("work or personal", () => {
  it.each(vectors.cases.map((c) => [c.name, c] as const))("%s", (_name, c) => {
    expect(answer(c)).toBe(c.expected);
  });

  it("keeps the vectors' list of personal email providers", () => {
    expect([...PERSONAL_PROVIDERS]).toEqual(vectors.personalProviders);
  });

  it("answers at least one case each way", () => {
    const answers = new Set(vectors.cases.map((c) => c.expected));
    expect([...answers].sort()).toEqual(["personal", "unsure", "work"]);
  });

  it("reads a website's host the same way the vectors do", () => {
    expect(websiteHost("https://ana@Portal.Example.test:8443/a?b#c")).toBe("portal.example.test");
    expect(websiteHost("portal.example.test/login")).toBe("portal.example.test");
    expect(websiteHost("androidapp://com.example.app")).toBeNull();
    expect(websiteHost("")).toBeNull();
    expect(websiteHost(null)).toBeNull();
  });

  it("remembers a No for the first website's host, without www", () => {
    expect(nudgeSite({ uris: ["androidapp://x", "https://www.Shop.example.test/cart"] })).toBe(
      "shop.example.test",
    );
    expect(nudgeSite({ uris: [] })).toBeNull();
  });

  it("starts an unsure row at Work when its signals disagree, and at Skip when there are none", () => {
    const work = {
      orgDomains: ["harbor-dental.example"],
      workSites: [] as string[],
      sharedWebsites: [] as string[],
      email: "ana@harbor-dental.example",
      usernames: [] as string[],
    };
    const disagree = sortLogin(
      { username: "ana.lopez@gmail.com", uris: ["https://harbor-dental.example/"] },
      work,
      null,
    );
    expect(disagree.answer).toBe("unsure");
    expect(reviewStart(disagree)).toBe("work");
    const none = sortLogin({ username: "ana", uris: ["https://forum.example.org/"] }, work, null);
    expect(none.answer).toBe("unsure");
    expect(reviewStart(none)).toBe("skip");
  });
});
