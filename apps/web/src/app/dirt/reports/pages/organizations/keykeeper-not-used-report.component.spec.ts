// Keykeeper: an organization's "Not used in the last 30, 90 or 180 days"
// (DESIGN.md, "When a login was last used"): each row says who used it last
// from the list's own reading of the event log, which happens once for the
// whole list, never once a row; and a use dated after today counts for nothing.
import { TestBed } from "@angular/core/testing";
import { ActivatedRoute } from "@angular/router";
import { mock } from "jest-mock-extended";
import { of } from "rxjs";

import { OrganizationUserApiService } from "@bitwarden/admin-console/common";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { Organization } from "@bitwarden/common/admin-console/models/domain/organization";
import { translate } from "@bitwarden/common/billing/keykeeper/plan-messages.spec-util";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { StateProvider } from "@bitwarden/common/platform/state";
import { FakeStateProvider, mockAccountServiceWith } from "@bitwarden/common/spec";
import { UserId } from "@bitwarden/common/types/guid";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
import { SyncService } from "@bitwarden/common/vault/abstractions/sync/sync.service.abstraction";
import { CipherType } from "@bitwarden/common/vault/enums";
import {
  dayOf,
  lastUsedByAnyoneWords,
  OrgLastUsedAnswer,
} from "@bitwarden/common/vault/keykeeper/last-used";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import { LoginView } from "@bitwarden/common/vault/models/view/login.view";
import { DialogService } from "@bitwarden/components";
import { LogService } from "@bitwarden/logging";
import { CipherFormConfigService, PasswordRepromptService } from "@bitwarden/vault";

import { KeykeeperAccessReviewService } from "../../../../keykeeper/access/access-review.service";
import { AdminConsoleCipherFormConfigService } from "../../../../vault/org-vault/services/admin-console-cipher-form-config.service";

import { KeykeeperOrgNotUsedReportComponent } from "./keykeeper-not-used-report.component";

const userId = "ana" as UserId;
const DAY = 86_400_000;
const today = dayOf(new Date());
const daysAgo = (days: number) => new Date(Date.now() - days * DAY).toISOString();

function login(id: string): CipherView {
  const cipher = new CipherView();
  cipher.id = id;
  cipher.name = id;
  cipher.type = CipherType.Login;
  cipher.login = new LoginView();
  cipher.organizationId = "acme";
  cipher.collectionIds = [];
  cipher.creationDate = new Date(Date.now() - 365 * DAY);
  return cipher;
}

/** Our own messages in English; upstream's read as their keys. */
const t = (key: string, ...values: string[]) => {
  try {
    return translate(key, ...values);
  } catch {
    return key;
  }
};

describe("KeykeeperOrgNotUsedReportComponent", () => {
  afterEach(() => TestBed.resetTestingModule());

  it("reads the event log once for the whole list, and a use dated after today counts for nothing", async () => {
    const used = Array.from({ length: 40 }, (_, i) => `used-${i}`);
    const rows = [
      ...used.map((id) => ({ cipherId: id, date: daysAgo(100), actingUserId: "ben" })),
      // A device with a wrong clock, or a member, said 2099.
      { cipherId: "ahead", date: "2099-12-31T23:59:59.000000Z", actingUserId: "mal" },
    ];
    let reads = 0;
    const answer: OrgLastUsedAnswer = {
      on: true,
      since: daysAgo(400),
      keptDays: null,
      get data() {
        reads += 1;
        return rows;
      },
    };
    const members = [{ userId: "ben", name: "Ben Ito", email: "ben@example.test" }];
    const items = [...used, "ahead", "never-used"].map(login);

    TestBed.configureTestingModule({
      providers: [
        { provide: StateProvider, useValue: new FakeStateProvider(mockAccountServiceWith(userId)) },
        { provide: ApiService, useValue: mock<ApiService>({ send: async () => answer }) },
        {
          provide: OrganizationUserApiService,
          useValue: mock<OrganizationUserApiService>({
            getAllMiniUserDetails: async () => ({ data: members }) as any,
          }),
        },
        {
          provide: KeykeeperAccessReviewService,
          useValue: mock<KeykeeperAccessReviewService>({
            load: async () =>
              ({
                items: new Map(items.map((item) => [item.id, item])),
                review: { folders: [] },
              }) as any,
          }),
        },
      ],
    });
    const i18n = {
      translationLocale: "en-US",
      t: (key: string, ...values: unknown[]) =>
        t(key, ...values.filter((v) => v != null).map(String)),
    };
    const component = TestBed.runInInjectionContext(
      () =>
        new KeykeeperOrgNotUsedReportComponent(
          mock<CipherService>(),
          mock<OrganizationService>({ organizations$: () => of([]) }),
          mock<DialogService>(),
          mockAccountServiceWith(userId),
          mock<PasswordRepromptService>(),
          i18n as unknown as I18nService,
          mock<SyncService>(),
          mock<CipherFormConfigService>(),
          mock<AdminConsoleCipherFormConfigService>(),
          mock<LogService>(),
          mock<ActivatedRoute>(),
        ),
    );
    component.organization = { id: "acme" } as Organization;

    await component.setCiphers();
    expect(reads).toBe(1);
    // Every login nobody used in the last 90 days, the one dated 2099 among them.
    expect(component.ciphers.map((c) => c.id).sort()).toEqual(
      [...used, "ahead", "never-used"].sort(),
    );

    // Another span lists again from the same reading.
    component["chooseSpan"](180);
    expect(reads).toBe(2);
    expect(component.ciphers.map((c) => c.id).sort()).toEqual(["ahead", "never-used"]);
    component["chooseSpan"](90);

    // Each row says what the item's own line says.
    const plain: OrgLastUsedAnswer = { ...answer, data: rows };
    const words = (id: string) => lastUsedByAnyoneWords(plain, id, members, today, t, "en-US");
    expect(component["lastUsed"].get("used-7")).toBe(words("used-7"));
    expect(component["lastUsed"].get("used-7")).toContain("Ben Ito");
    expect(component["lastUsed"].get("ahead")).toBe(words("never-used"));
  });
});
