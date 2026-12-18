import { changeOutlook, SITE_PASSWORD_CHANGE_ASKS, siteAsks } from "./password-change-asks";

describe("Keykeeper: what sites' password changes ask for", () => {
  it("knows only what the sites' public help says, by domain or a parent's", () => {
    expect(siteAsks("www.dropbox.com")).toBe("emailLink");
    expect(siteAsks("accounts.intuit.com")).toBe("code");
    expect(siteAsks("dashboard.stripe.com:443")).toBe("code");
    expect(siteAsks("example.com")).toBeNull();
    expect(siteAsks(null)).toBeNull();
    // An entry named like an object's own property is still only data.
    expect(siteAsks("constructor")).toBeNull();
    expect(Object.keys(SITE_PASSWORD_CHANGE_ASKS).length).toBeGreaterThan(0);
  });

  it("says a login with an authenticator key will likely go through, and which probably need the person", () => {
    expect(changeOutlook("example.com", true)).toBe("onItsOwn");
    expect(changeOutlook("accounts.intuit.com", true)).toBe("onItsOwn");
    expect(changeOutlook("accounts.intuit.com", false)).toBe("needsYou");
    expect(changeOutlook("www.dropbox.com", true)).toBe("needsYou");
    expect(changeOutlook("example.com", false)).toBe("unknown");
  });
});
