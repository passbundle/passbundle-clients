// Keykeeper: a login's "Last used" in its view, in the web vault, the
// extension, and the admin console, and "Last used by anyone" there for an
// organization's owners and admins (DESIGN.md, "When a login was last used");
// and copying a one-time code counting as a use.
import { TestBed } from "@angular/core/testing";
import { mock } from "jest-mock-extended";
import { firstValueFrom, of } from "rxjs";

// This import has been flagged as unallowed for this class. It may be involved in a circular dependency loop.
// eslint-disable-next-line no-restricted-imports
import { OrganizationUserApiService } from "@bitwarden/admin-console/common";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { BillingAccountProfileStateService } from "@bitwarden/common/billing/abstractions";
import { translate } from "@bitwarden/common/billing/keykeeper/plan-messages.spec-util";
import { EventCollectionService } from "@bitwarden/common/dirt/event-logs";
import { ConfigService } from "@bitwarden/common/platform/abstractions/config/config.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { StateProvider } from "@bitwarden/common/platform/state";
import { FakeStateProvider, mockAccountServiceWith } from "@bitwarden/common/spec";
import { UserId } from "@bitwarden/common/types/guid";
import { TotpService } from "@bitwarden/common/vault/abstractions/totp.service";
import { ViewPasswordHistoryService } from "@bitwarden/common/vault/abstractions/view-password-history.service";
import { CipherType } from "@bitwarden/common/vault/enums";
import { addDays, dayOf, LAST_USED_TYPE } from "@bitwarden/common/vault/keykeeper/last-used";
import { KEYKEEPER_LAST_USED_OPEN } from "@bitwarden/common/vault/keykeeper/last-used-state";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import { LoginView } from "@bitwarden/common/vault/models/view/login.view";
import { ToastService } from "@bitwarden/components";

// Through the library's index first, as the apps load it.
import { CopyCipherFieldService } from "..";
import { ItemHistoryV2Component } from "../cipher-view/item-history/item-history-v2.component";
import { PasswordRepromptService } from "../services/password-reprompt.service";

const userId = "ana" as UserId;

/** Our own sentences in English; upstream's keys as they are. */
const i18n = {
  translationLocale: "en-US",
  t: (key: string, ...values: unknown[]) => {
    try {
      return translate(key, ...values.filter((v) => v != null).map(String));
    } catch {
      return key;
    }
  },
};

function login(overrides: Partial<CipherView> = {}): CipherView {
  const cipher = new CipherView();
  cipher.id = "front-desk";
  cipher.name = "Front desk";
  cipher.type = CipherType.Login;
  cipher.login = new LoginView();
  cipher.login.username = "frontdesk";
  cipher.login.password = "cipher-password";
  cipher.login.totp = "JBSWY3DPEHPK3PXP";
  cipher.organizationUseTotp = true;
  cipher.viewPassword = true;
  cipher.creationDate = new Date(2025, 0, 1);
  cipher.revisionDate = new Date(2025, 0, 1);
  return Object.assign(cipher, overrides);
}

describe("a login's Last used, in its view", () => {
  let state: FakeStateProvider;
  const today = dayOf(new Date());

  async function render(
    cipher: CipherView,
    admin: Partial<{
      on: boolean;
      api: ApiService;
      members: OrganizationUserApiService;
      organizations: OrganizationService;
    }> = {},
  ) {
    await TestBed.configureTestingModule({
      imports: [ItemHistoryV2Component],
      providers: [
        { provide: I18nService, useValue: i18n },
        { provide: AccountService, useValue: mockAccountServiceWith(userId) },
        { provide: StateProvider, useValue: state },
        { provide: ConfigService, useValue: { getFeatureFlag$: () => of(false) } },
        { provide: ViewPasswordHistoryService, useValue: mock<ViewPasswordHistoryService>() },
        ...(admin.api ? [{ provide: ApiService, useValue: admin.api }] : []),
        ...(admin.members
          ? [{ provide: OrganizationUserApiService, useValue: admin.members }]
          : []),
        ...(admin.organizations
          ? [{ provide: OrganizationService, useValue: admin.organizations }]
          : []),
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(ItemHistoryV2Component);
    fixture.componentRef.setInput("cipher", cipher);
    fixture.componentRef.setInput("keykeeperAdminConsole", admin.on ?? false);
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
    const line = (testId: string) =>
      (fixture.nativeElement as HTMLElement)
        .querySelector(`[data-testid="${testId}"]`)
        ?.textContent?.replace(/\s+/g, " ")
        .trim() ?? null;
    return { fixture, line };
  }

  const keep = (items: Record<string, string>) =>
    state.getUser(userId, KEYKEEPER_LAST_USED_OPEN).update(() => ({
      type: LAST_USED_TYPE,
      since: "2025-06-01",
      items,
    }));

  beforeEach(() => {
    state = new FakeStateProvider(mockAccountServiceWith(userId));
  });

  afterEach(() => TestBed.resetTestingModule());

  it("says when the person last used it, from the account's days", async () => {
    await keep({ "front-desk": addDays(today, -3) });
    const { line } = await render(login());
    expect(line("keykeeper-last-used")).toBe("Last used: 3 days ago");
  });

  it("says Today, and Not used yet with no day", async () => {
    await keep({ "front-desk": today });
    expect((await render(login())).line("keykeeper-last-used")).toBe("Last used: Today");
    TestBed.resetTestingModule();

    state = new FakeStateProvider(mockAccountServiceWith(userId));
    expect((await render(login())).line("keykeeper-last-used")).toBe("Last used: Not used yet");
  });

  it("shows nothing for an item that isn't a login", async () => {
    const note = login({ type: CipherType.SecureNote, login: undefined });
    expect((await render(note)).line("keykeeper-last-used")).toBeNull();
  });

  it("in the admin console, shows its owners and admins who used it last, from the event log", async () => {
    await keep({ "front-desk": addDays(today, -40) });
    const api = mock<ApiService>();
    api.send.mockResolvedValue({
      on: true,
      since: "2025-03-03T12:00:00.000000Z",
      data: [
        {
          cipherId: "front-desk",
          date: new Date(Date.now() - 86_400_000).toISOString(),
          actingUserId: "ben-user",
        },
      ],
    });
    const members = mock<OrganizationUserApiService>();
    members.getAllMiniUserDetails.mockResolvedValue({
      data: [{ id: "ben-member", userId: "ben-user", name: "Ben Ito", email: "ben@example.test" }],
    } as any);
    const organizations = mock<OrganizationService>({
      organizations$: () => of([{ id: "org", isAdmin: true }] as any),
    });
    const { line } = await render(login({ organizationId: "org" }), {
      on: true,
      api,
      members,
      organizations,
    });
    expect(api.send).toHaveBeenCalledWith(
      "GET",
      "/keykeeper/organizations/org/last-used",
      null,
      true,
      true,
    );
    expect(line("keykeeper-last-used-by-anyone")).toBe(
      "Last used by anyone: Yesterday, by Ben Ito",
    );
    // Their own Last used is still their own.
    expect(line("keykeeper-last-used")).toMatch(/^Last used: \w+ \d{4}$/);
  });

  it("asks nothing for someone who isn't an owner or admin there, nor outside the admin console", async () => {
    const api = mock<ApiService>();
    const members = mock<OrganizationUserApiService>();
    const organizations = mock<OrganizationService>({
      organizations$: () => of([{ id: "org", isAdmin: false }] as any),
    });
    const user = await render(login({ organizationId: "org" }), {
      on: true,
      api,
      members,
      organizations,
    });
    expect(user.line("keykeeper-last-used-by-anyone")).toBeNull();
    TestBed.resetTestingModule();

    const vault = await render(login({ organizationId: "org" }), {
      on: false,
      api,
      members,
      organizations: mock<OrganizationService>({
        organizations$: () => of([{ id: "org", isAdmin: true }] as any),
      }),
    });
    expect(vault.line("keykeeper-last-used-by-anyone")).toBeNull();
    expect(api.send).not.toHaveBeenCalled();
  });
});

describe("copying a login's one-time code", () => {
  it("is a use of the login; copying its username isn't", async () => {
    const state = new FakeStateProvider(mockAccountServiceWith(userId));
    const service = new CopyCipherFieldService(
      mock<PlatformUtilsService>(),
      mock<ToastService>(),
      mock<EventCollectionService>(),
      mock<PasswordRepromptService>(),
      { getCode$: () => of({ code: "123456", period: 30 }) } as unknown as TotpService,
      { t: (key: string) => key } as I18nService,
      mock<BillingAccountProfileStateService>({ hasPremiumFromAnySource$: () => of(true) }),
      mockAccountServiceWith(userId),
      state,
    );
    const days = async () =>
      (await firstValueFrom(state.getUser(userId, KEYKEEPER_LAST_USED_OPEN).state$))?.items ?? {};

    expect(await service.copy("frontdesk", "username", login())).toBe(true);
    expect(await days()).toEqual({});
    expect(await service.copy("JBSWY3DPEHPK3PXP", "totp", login())).toBe(true);
    expect(await days()).toEqual({ "front-desk": dayOf(new Date()) });
  });
});
