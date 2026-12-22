// Keykeeper: a new account whose master password couldn't be checked against
// leaked passwords is marked, so its first sign-in asks (DESIGN.md, "Master
// password rules (D47.3)", rule 5). The account is already made by then: a
// mark this device can't write never stops signing in to it.

import { TestBed } from "@angular/core/testing";
import { ActivatedRoute, Router } from "@angular/router";
import { mock, MockProxy } from "jest-mock-extended";
import { BehaviorSubject } from "rxjs";

import { PremiumInterestStateService } from "@bitwarden/angular/billing/services/premium-interest/premium-interest-state.service.abstraction";
import { AuditService } from "@bitwarden/common/abstractions/audit.service";
import { AccountApiService } from "@bitwarden/common/auth/abstractions/account-api.service";
import { DeepLinkRedirectService } from "@bitwarden/common/auth/deep-link-redirect";
import { OrganizationInviteService } from "@bitwarden/common/auth/organization-invite";
import {
  KEYKEEPER_MASTER_PASSWORD_NEW_ACCOUNTS,
  KeykeeperMasterPasswordRecheck,
} from "@bitwarden/common/key-management/keykeeper/master-password-recheck";
import {
  Environment,
  EnvironmentService,
} from "@bitwarden/common/platform/abstractions/environment.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { ValidationService } from "@bitwarden/common/platform/abstractions/validation.service";
import { FakeAccountService, FakeStateProvider, mockAccountInfoWith } from "@bitwarden/common/spec";
import { UserId } from "@bitwarden/common/types/guid";
// eslint-disable-next-line no-restricted-imports
import { AnonLayoutWrapperDataService, ToastService } from "@bitwarden/components";

import { LoginStrategyServiceAbstraction, LoginSuccessHandlerService } from "../../../common";

import { RegistrationFinishComponent } from "./registration-finish.component";
import { RegistrationFinishService } from "./registration-finish.service";

const ANA = "ana-user-id" as UserId;
const EMAIL = "ana@example.test";
const GOOD = "seven owls hum softly at dawn";

describe("RegistrationFinishComponent, when the new account's mark can't be written", () => {
  let finish: MockProxy<RegistrationFinishService>;
  let login: MockProxy<LoginStrategyServiceAbstraction>;
  let toast: MockProxy<ToastService>;
  let router: MockProxy<Router>;
  let audit: MockProxy<AuditService>;
  let states: FakeStateProvider;
  let recheck: KeykeeperMasterPasswordRecheck;
  let component: RegistrationFinishComponent;
  let diskFull: boolean;

  beforeEach(() => {
    finish = mock<RegistrationFinishService>();
    finish.finishRegistration.mockResolvedValue();
    login = mock<LoginStrategyServiceAbstraction>();
    toast = mock<ToastService>();
    router = mock<Router>();
    router.navigate.mockResolvedValue(true);
    audit = mock<AuditService>();
    audit.passwordLeaked.mockResolvedValue(0);
    const accounts = new FakeAccountService({ [ANA]: mockAccountInfoWith({ email: EMAIL }) });
    states = new FakeStateProvider(accounts);
    recheck = new KeykeeperMasterPasswordRecheck(states, audit, accounts, {
      environment$: new BehaviorSubject({
        getApiUrl: () => "https://vault.example.test/api",
      } as unknown as Environment),
    } as unknown as EnvironmentService);
    diskFull = true;
    const list = states.global.getFake(KEYKEEPER_MASTER_PASSWORD_NEW_ACCOUNTS);
    const write = list.update.bind(list);
    jest
      .spyOn(list, "update")
      .mockImplementation((...args) =>
        diskFull ? Promise.reject(new Error("quota exceeded")) : write(...args),
      );
    // The sign-in's end asks, as DefaultLoginSuccessHandlerService does.
    const handler = mock<LoginSuccessHandlerService>();
    handler.run.mockImplementation(async (userId, masterPassword) => {
      await recheck.recheck(userId, masterPassword);
    });

    TestBed.configureTestingModule({
      providers: [{ provide: KeykeeperMasterPasswordRecheck, useValue: recheck }],
    });
    component = TestBed.runInInjectionContext(
      () =>
        new RegistrationFinishComponent(
          mock<ActivatedRoute>(),
          router,
          toast,
          { t: (key: string) => key } as unknown as I18nService,
          finish,
          mock<ValidationService>(),
          mock<AccountApiService>(),
          login,
          mock<LogService>(),
          mock<AnonLayoutWrapperDataService>(),
          handler,
          mock<PremiumInterestStateService>(),
          mock<DeepLinkRedirectService>(),
          mock<OrganizationInviteService>(),
        ),
    );
    component.email = EMAIL;
  });

  afterEach(() => TestBed.resetTestingModule());

  const unchecked = { newPassword: GOOD, keykeeperBreachUnchecked: true };

  it("signs in to the account it made, and that sign-in asks", async () => {
    login.logIn.mockResolvedValue({ userId: ANA, masterPassword: GOOD } as never);
    await component.handlePasswordFormSubmit(unchecked);
    await component.handleKeykeeperRecoveryComplete({ strict: true });
    expect(finish.finishRegistration).toHaveBeenCalledTimes(1);
    expect(toast.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ variant: "success", message: "newAccountCreated2" }),
    );
    expect(login.logIn).toHaveBeenCalledTimes(1);
    expect(router.navigate).toHaveBeenCalledWith(["/keykeeper/second-step"]);
    expect(component.submitting).toBe(false);
    expect(audit.passwordLeaked).toHaveBeenCalledWith(GOOD);
  });

  it("goes on to two-step login, and the unlock after it asks once the disk takes it", async () => {
    login.logIn.mockResolvedValue({ requiresTwoFactor: true } as never);
    await component.handlePasswordFormSubmit(unchecked);
    await component.handleKeykeeperRecoveryComplete({ strict: true });
    expect(finish.finishRegistration).toHaveBeenCalledTimes(1);
    expect(router.navigate).toHaveBeenCalledWith(["/2fa"]);
    // Two-step login's end passes no master password; the disk is back.
    diskFull = false;
    expect(await recheck.recheck(ANA, null)).toBe("nothing");
    expect(await recheck.recheck(ANA, GOOD)).toBe("clean");
    expect(audit.passwordLeaked).toHaveBeenCalledTimes(1);
  });
});
