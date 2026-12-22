// Keykeeper: the person's "Not used in the last 30, 90 or 180 days" (DESIGN.md,
// "When a login was last used"): 90 days each time it opens, and another span
// lists again from what was loaded.
import { TestBed } from "@angular/core/testing";
import { mock } from "jest-mock-extended";
import { of } from "rxjs";

import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { translate } from "@bitwarden/common/billing/keykeeper/plan-messages.spec-util";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { StateProvider } from "@bitwarden/common/platform/state";
import { FakeStateProvider, mockAccountServiceWith } from "@bitwarden/common/spec";
import { UserId } from "@bitwarden/common/types/guid";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
import { SyncService } from "@bitwarden/common/vault/abstractions/sync/sync.service.abstraction";
import { CipherType } from "@bitwarden/common/vault/enums";
import {
  addDays,
  dayOf,
  LAST_USED_TYPE,
  monthDayInWords,
} from "@bitwarden/common/vault/keykeeper/last-used";
import { KEYKEEPER_LAST_USED_OPEN } from "@bitwarden/common/vault/keykeeper/last-used-state";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import { LoginView } from "@bitwarden/common/vault/models/view/login.view";
import { DialogService } from "@bitwarden/components";
import { LogService } from "@bitwarden/logging";
import { CipherFormConfigService, PasswordRepromptService } from "@bitwarden/vault";

import { AdminConsoleCipherFormConfigService } from "../../../vault/org-vault/services/admin-console-cipher-form-config.service";

import { KeykeeperNotUsedReportComponent } from "./keykeeper-not-used-report.component";

const userId = "ana" as UserId;
const today = dayOf(new Date());

function login(id: string, addedDaysAgo: number): CipherView {
  const cipher = new CipherView();
  cipher.id = id;
  cipher.name = id;
  cipher.type = CipherType.Login;
  cipher.login = new LoginView();
  cipher.edit = true;
  cipher.creationDate = new Date(Date.now() - addedDaysAgo * 86_400_000);
  return cipher;
}

describe("KeykeeperNotUsedReportComponent", () => {
  async function open(since = addDays(today, -400)): Promise<KeykeeperNotUsedReportComponent> {
    const state = new FakeStateProvider(mockAccountServiceWith(userId));
    await state.getUser(userId, KEYKEEPER_LAST_USED_OPEN).update(() => ({
      type: LAST_USED_TYPE,
      since,
      items: { "used-60-days-ago": addDays(today, -60) },
    }));
    TestBed.configureTestingModule({ providers: [{ provide: StateProvider, useValue: state }] });
    // Our own messages in English; upstream's (the base report's "all", say)
    // aren't in brand/messages.en.json, so they read as their keys.
    const ours = (key: string, values: string[]) => {
      try {
        return translate(key, ...values);
      } catch {
        return null;
      }
    };
    const i18n = {
      translationLocale: "en-US",
      t: (key: string, ...values: unknown[]) =>
        ours(key, values.filter((v) => v != null).map(String)) ?? key,
    };
    const component = TestBed.runInInjectionContext(
      () =>
        new KeykeeperNotUsedReportComponent(
          mock<CipherService>({
            getAllDecrypted: async () => [
              login("used-60-days-ago", 365),
              login("never-used", 365),
              login("added-lately", 10),
            ],
          }),
          mock<OrganizationService>({ organizations$: () => of([]) }),
          mock<DialogService>(),
          mockAccountServiceWith(userId),
          mock<PasswordRepromptService>(),
          i18n as unknown as I18nService,
          mock<SyncService>(),
          mock<CipherFormConfigService>(),
          mock<AdminConsoleCipherFormConfigService>(),
          mock<LogService>(),
        ),
    );
    await component.setCiphers();
    return component;
  }

  afterEach(() => TestBed.resetTestingModule());

  it("opens on 90 days, each time", async () => {
    const component = await open();
    expect(component["span"]).toBe(90);
    expect(component["heading"]).toBe("Not used in the last 90 days");
    expect(component.ciphers.map((c) => c.id)).toEqual(["never-used"]);
    TestBed.resetTestingModule();

    // Another span picked last time isn't kept.
    component["chooseSpan"](30);
    expect((await open())["span"]).toBe(90);
  });

  it("lists again for another span, without loading again", async () => {
    const component = await open();
    component["chooseSpan"](30);
    expect(component["heading"]).toBe("Not used in the last 30 days");
    expect(component.ciphers.map((c) => c.id)).toEqual(["never-used", "used-60-days-ago"]);
    component["chooseSpan"](180);
    expect(component["heading"]).toBe("Not used in the last 180 days");
    expect(component.ciphers.map((c) => c.id)).toEqual(["never-used"]);
  });

  it("in counting's first week, lists nothing and says when it fills in, never Good news", async () => {
    const since = addDays(today, -3);
    const component = await open(since);
    expect(component["heading"]).toBeNull();
    expect(component["note"]).toBe(
      `Counting started on ${monthDayInWords(since, "en-US")}. This list fills in after a week.`,
    );
    expect(component.ciphers).toEqual([]);
    expect(component["cantTell"]).toBe(true);
  });
});
