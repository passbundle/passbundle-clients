import { mock, MockProxy } from "jest-mock-extended";
import { firstValueFrom, of, throwError } from "rxjs";

// eslint-disable-next-line no-restricted-imports
import { LogoutReason } from "@bitwarden/auth/common";

import { FakeGlobalStateProvider } from "../../../spec";
import { OrganizationService } from "../../admin-console/abstractions/organization/organization.service.abstraction";
import { OrganizationUserStatusType } from "../../admin-console/enums";
import { translate } from "../../billing/keykeeper/plan-messages.spec-util";
import { UserId } from "../../types/guid";

import { keepSignedOut, signedOutLine$ } from "./signed-out";
import { keykeeperHeardSignOut } from "./signed-out-heard";

const USER = "mia-user-id" as UserId;
const COVERS = {
  status: OrganizationUserStatusType.Confirmed,
  useResetPassword: true,
  resetPasswordEnrolled: true,
};
const SIGNED_OUT = "You've been signed out.";
const COMPANY =
  "You've been signed out. If your master password doesn't work, ask the person who manages your company's PassBundle.";

describe("what the sign-in page says after the server ended the session", () => {
  let states: FakeGlobalStateProvider;
  let organizations: MockProxy<OrganizationService>;

  const signsOut = async (reason: LogoutReason, theirs: object[] = [], userId = USER) => {
    organizations.organizations$.mockReturnValue(of(theirs) as never);
    await keepSignedOut(states, organizations, reason, userId);
    const line = await firstValueFrom(signedOutLine$(states));
    return line == null ? null : translate(line.key, line.names.join(" and "));
  };

  beforeEach(() => {
    states = new FakeGlobalStateProvider();
    organizations = mock<OrganizationService>();
  });

  it("says so, whether the server told this device or it found out when it asked", async () => {
    for (const reason of [
      "logoutNotification",
      "sessionExpired",
      "invalidSecurityStamp",
      "invalidAccessToken",
    ] as const) {
      expect(await signsOut(reason)).toBe(SIGNED_OUT);
    }
  });

  it("says whom to ask when one of their companies could have set a new master password", async () => {
    expect(await signsOut("logoutNotification", [{ ...COVERS, enabled: true }])).toBe(COMPANY);
    for (const missing of [
      { resetPasswordEnrolled: false },
      { useResetPassword: false },
      { status: OrganizationUserStatusType.Accepted },
    ]) {
      expect(await signsOut("logoutNotification", [{ ...COVERS, ...missing }])).toBe(SIGNED_OUT);
    }
  });

  it("says nothing after they sign out themselves, or a timeout does, also after an earlier one", async () => {
    expect(await signsOut("userInitiated")).toBeNull();
    await signsOut("logoutNotification", [COVERS]);
    expect(await signsOut("vaultTimeout")).toBeNull();
  });

  it("keeps what it had when the rest of the same sign-out runs again, with no account left", async () => {
    await signsOut("logoutNotification", [COVERS]);
    await keepSignedOut(states, organizations, "sessionExpired", undefined);
    expect(await firstValueFrom(signedOutLine$(states))).toEqual({
      key: "keykeeperSignedOutCompany",
      names: [],
    });
  });

  it("says who requires two-step login when the server's notice said so", async () => {
    keykeeperHeardSignOut(USER, "setUpTwoStep", ["Harbor Print Co."]);
    expect(await signsOut("logoutNotification", [COVERS])).toBe(
      "Harbor Print Co. requires two-step login. Sign in again to set it up.",
    );
    keykeeperHeardSignOut(USER, "setUpTwoStep", ["Acme Dental", "Harbor Print Co."]);
    expect(await signsOut("logoutNotification")).toBe(
      "Acme Dental and Harbor Print Co. require two-step login. Sign in again to set it up.",
    );
  });

  it("takes a reason it doesn't know, or names that aren't, as a sign-out like any other", async () => {
    for (const [reason, names] of [
      ["somethingLater", ["Harbor Print Co."]],
      ["setUpTwoStep", []],
      ["setUpTwoStep", [42]],
      ["setUpTwoStep", ["Harbor Print Co.", ""]],
      ["setUpTwoStep", "Harbor Print Co."],
      [undefined, undefined],
    ] as const) {
      keykeeperHeardSignOut(USER, reason, names);
      expect(await signsOut("logoutNotification")).toBe(SIGNED_OUT);
    }
  });

  it("says why only for the account and the sign-out the notice started, once", async () => {
    keykeeperHeardSignOut("someone-else" as UserId, "setUpTwoStep", ["Harbor Print Co."]);
    expect(await signsOut("logoutNotification")).toBe(SIGNED_OUT);
    keykeeperHeardSignOut(USER, "setUpTwoStep", ["Harbor Print Co."]);
    expect(await signsOut("userInitiated")).toBeNull();
    expect(await signsOut("logoutNotification")).toBe(SIGNED_OUT);
    keykeeperHeardSignOut(USER, "setUpTwoStep", ["Harbor Print Co."]);
    expect(await signsOut("invalidSecurityStamp")).toBe(SIGNED_OUT);
  });

  it("never stops the sign-out", async () => {
    organizations.organizations$.mockReturnValue(throwError(() => new Error("gone")));
    await expect(
      keepSignedOut(states, organizations, "logoutNotification", USER),
    ).resolves.toBeUndefined();
  });
});
