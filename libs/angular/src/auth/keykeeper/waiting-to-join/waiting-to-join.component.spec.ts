import { ComponentFixture, TestBed } from "@angular/core/testing";
import { mock, MockProxy } from "jest-mock-extended";
import { BehaviorSubject } from "rxjs";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { Organization } from "@bitwarden/common/admin-console/models/domain/organization";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { SyncService } from "@bitwarden/common/platform/sync";
import { mockAccountServiceWith } from "@bitwarden/common/spec";
import { UserId } from "@bitwarden/common/types/guid";

import {
  KeykeeperWaitingToJoinComponent,
  WaitingToJoin,
  waitingToJoinSentence,
} from "./waiting-to-join.component";

const USER = "11111111-2222-3333-4444-555555555555" as UserId;
const harbor: WaitingToJoin = {
  organizationId: "harbor",
  name: "Harbor Print Co.",
  automatic: true,
  ownersOnly: false,
  invited: false,
};

describe("KeykeeperWaitingToJoinComponent", () => {
  let fixture: ComponentFixture<KeykeeperWaitingToJoinComponent>;
  let api: MockProxy<ApiService>;
  let organizations$: BehaviorSubject<Organization[]>;
  let lastSync$: BehaviorSubject<Date | null>;

  const said = () =>
    [
      ...(fixture.nativeElement as HTMLElement).querySelectorAll('[data-testid="waiting-to-join"]'),
    ].map((e) => e.textContent?.replace(/\s+/g, " ").trim());

  /** Long enough for the server's answer to come and be shown. */
  async function settle() {
    await new Promise((resolve) => setTimeout(resolve));
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function render() {
    fixture = TestBed.createComponent(KeykeeperWaitingToJoinComponent);
    fixture.detectChanges();
    await settle();
  }

  beforeEach(() => {
    api = mock<ApiService>();
    organizations$ = new BehaviorSubject<Organization[]>([]);
    lastSync$ = new BehaviorSubject<Date | null>(new Date(1));
    const organizationService = mock<OrganizationService>();
    organizationService.organizations$.mockReturnValue(organizations$);
    const syncService = mock<SyncService>();
    syncService.lastSync$.mockReturnValue(lastSync$);
    TestBed.configureTestingModule({
      imports: [KeykeeperWaitingToJoinComponent],
      providers: [
        { provide: ApiService, useValue: api },
        { provide: AccountService, useValue: mockAccountServiceWith(USER) },
        { provide: OrganizationService, useValue: organizationService },
        { provide: SyncService, useValue: syncService },
        { provide: I18nService, useValue: { t: (key: string) => key } },
      ],
    });
  });

  it("says why nothing shows yet, for each organization they joined", async () => {
    api.send.mockResolvedValue({
      data: [harbor, { ...harbor, organizationId: "other", name: "Acme", automatic: false }],
    });
    await render();

    expect(api.send.mock.calls[0].slice(0, 2)).toEqual([
      "GET",
      "/keykeeper/organizations/waiting-to-join",
    ]);
    expect(said()).toEqual([
      "You've joined Harbor Print Co. Its shared logins show up here once an owner or admin next opens PassBundle in a browser.",
      "You've joined Acme. Its shared logins show up here once an owner or admin lets you in.",
    ]);
  });

  it("goes away by itself once they're in, before the server is asked again", async () => {
    api.send.mockResolvedValue({ data: [harbor] });
    fixture = TestBed.createComponent(KeykeeperWaitingToJoinComponent);
    expect(fixture.componentInstance.showing()).toBeNull();
    fixture.detectChanges();
    await settle();
    expect(said()).toHaveLength(1);
    expect(fixture.componentInstance.showing()).toBe(true);

    organizations$.next([{ id: "harbor" } as Organization]);
    await settle();

    expect(said()).toEqual([]);
    expect(fixture.componentInstance.showing()).toBe(false);
    expect(api.send).toHaveBeenCalledTimes(1);
  });

  it("goes away at the next sync when they were turned down, and then stops asking", async () => {
    api.send.mockResolvedValueOnce({ data: [harbor] }).mockResolvedValue({ data: [] });
    await render();
    expect(said()).toHaveLength(1);

    lastSync$.next(new Date(2));
    await settle();
    expect(said()).toEqual([]);

    lastSync$.next(new Date(3));
    await settle();
    expect(api.send).toHaveBeenCalledTimes(2);
  });

  it("says how to join while the invitation they signed up with waits, and what they wait for once they have", async () => {
    api.send
      .mockResolvedValueOnce({ data: [{ ...harbor, automatic: false, invited: true }] })
      .mockResolvedValue({ data: [harbor] });
    await render();
    expect(said()).toEqual([
      "Harbor Print Co. invited you. To join, open the link in its invitation email. If the link has ended, ask an owner or admin to send it again.",
    ]);

    // They joined, in another tab.
    lastSync$.next(new Date(2));
    await settle();
    expect(said()).toEqual([
      "You've joined Harbor Print Co. Its shared logins show up here once an owner or admin next opens PassBundle in a browser.",
    ]);
  });

  it("says nothing to anyone else, or when the server doesn't answer", async () => {
    api.send.mockResolvedValue({ data: [] });
    await render();
    expect(said()).toEqual([]);

    api.send.mockRejectedValue(new Error("Not found"));
    await render();
    expect(said()).toEqual([]);
    expect(fixture.componentInstance.showing()).toBe(false);
  });
});

describe("waitingToJoinSentence", () => {
  it("names only an owner where only an owner can let them in", () => {
    expect(waitingToJoinSentence({ ...harbor, ownersOnly: true })).toBe(
      "You've joined Harbor Print Co. Its shared logins show up here once an owner next opens PassBundle in a browser.",
    );
  });

  it("says where the logins show up, on a page that doesn't list them", () => {
    expect(waitingToJoinSentence({ ...harbor, automatic: false }, "in your vault")).toBe(
      "You've joined Harbor Print Co. Its shared logins show up in your vault once an owner or admin lets you in.",
    );
  });
});
