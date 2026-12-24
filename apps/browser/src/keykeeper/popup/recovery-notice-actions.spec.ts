import { Injector } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { Router } from "@angular/router";
import { mock, MockProxy } from "jest-mock-extended";
import { of } from "rxjs";

import { KeykeeperRecoveryNoticesService } from "@bitwarden/angular/auth/keykeeper/recovery-notices/recovery-notices.service";
import { FeatureFlag } from "@bitwarden/common/enums/feature-flag.enum";
import { ConfigService } from "@bitwarden/common/platform/abstractions/config/config.service";
import { EnvironmentService } from "@bitwarden/common/platform/abstractions/environment.service";
import { UserId } from "@bitwarden/common/types/guid";

import { BrowserApi } from "../../platform/browser/browser-api";

import { keykeeperExtensionRecoveryNoticeActions } from "./recovery-notice-actions";

describe("keykeeperExtensionRecoveryNoticeActions", () => {
  const userId = "user-1" as UserId;
  let notices: MockProxy<KeykeeperRecoveryNoticesService>;
  let configService: MockProxy<ConfigService>;
  let router: MockProxy<Router>;
  let createTabSpy: jest.SpyInstance;
  let injector: Injector;

  beforeEach(() => {
    notices = mock<KeykeeperRecoveryNoticesService>();
    notices.stillShown.mockResolvedValue(true);
    configService = mock<ConfigService>();
    configService.getFeatureFlag.mockResolvedValue(false);
    router = mock<Router>();
    router.navigate.mockResolvedValue(true);
    createTabSpy = jest.spyOn(BrowserApi, "createNewTab").mockResolvedValue({} as chrome.tabs.Tab);

    TestBed.configureTestingModule({
      providers: [
        { provide: KeykeeperRecoveryNoticesService, useValue: notices },
        { provide: ConfigService, useValue: configService },
        { provide: Router, useValue: router },
        {
          provide: EnvironmentService,
          useValue: { environment$: of({ getWebVaultUrl: () => "https://vault.example.test" }) },
        },
      ],
    });
    injector = TestBed.inject(Injector);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it("opens the web vault tabs for Getting back in, Sign-in history, and Security, Keys while still shown", async () => {
    const actions = keykeeperExtensionRecoveryNoticeActions(injector);

    await actions.makeNewRecoveryCode(userId);
    expect(createTabSpy).toHaveBeenLastCalledWith(
      "https://vault.example.test/#/settings/security/getting-back-in",
    );

    await actions.openSignInHistory(userId);
    expect(createTabSpy).toHaveBeenLastCalledWith(
      "https://vault.example.test/#/settings/security/sign-in-history",
    );

    await actions.changeEncryptionKey(userId);
    expect(createTabSpy).toHaveBeenLastCalledWith(
      "https://vault.example.test/#/settings/security/security-keys",
    );
  });

  it("opens the extension's password page when enabled or the web vault's otherwise, and does nothing if locked", async () => {
    const actions = keykeeperExtensionRecoveryNoticeActions(injector);

    await actions.changeMasterPassword(userId);
    expect(createTabSpy).toHaveBeenLastCalledWith(
      "https://vault.example.test/#/settings/security/password",
    );

    configService.getFeatureFlag.mockImplementation(
      async (flag) => flag === FeatureFlag.PM32413_MultiClientPasswordManagement,
    );
    await actions.changeMasterPassword(userId);
    expect(router.navigate).toHaveBeenCalledWith(["/settings-password"]);

    createTabSpy.mockClear();
    notices.stillShown.mockResolvedValue(false);
    await actions.makeNewRecoveryCode(userId);
    expect(createTabSpy).not.toHaveBeenCalled();
  });
});
