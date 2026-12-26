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
    const key = await firstValueFrom(signedOutLine$(states));
    return key == null ? null : translate(key);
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
    expect(await firstValueFrom(signedOutLine$(states))).toBe("keykeeperSignedOutCompany");
  });

  it("never stops the sign-out", async () => {
    organizations.organizations$.mockReturnValue(throwError(() => new Error("gone")));
    await expect(
      keepSignedOut(states, organizations, "logoutNotification", USER),
    ).resolves.toBeUndefined();
  });
});
