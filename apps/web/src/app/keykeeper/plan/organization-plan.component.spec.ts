import { ComponentFixture, TestBed } from "@angular/core/testing";
import { ActivatedRoute, convertToParamMap } from "@angular/router";
import { mock, MockProxy } from "jest-mock-extended";
import { BehaviorSubject, of } from "rxjs";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { Organization } from "@bitwarden/common/admin-console/models/domain/organization";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { KeykeeperPlanEnforced } from "@bitwarden/common/billing/keykeeper/keykeeper-plan";
import { SyncService } from "@bitwarden/common/platform/sync";
import { mockAccountServiceWith } from "@bitwarden/common/spec";
import { UserId } from "@bitwarden/common/types/guid";

import {
  FAMILIES_PENDING_CHECK_MS,
  KeykeeperOrganizationPlanComponent,
} from "./organization-plan.component";

const USER = "user-1" as UserId;

function plan(fields: Partial<KeykeeperPlanEnforced>): KeykeeperPlanEnforced {
  return {
    enforced: true,
    plan: "families",
    state: "trial",
    freeUntil: null,
    freeWhy: null,
    until: null,
    renews: null,
    endsAt: null,
    storageGb: 1,
    people: 6,
    coveredBy: null,
    canManage: true,
    canPay: true,
    ownersOnlyFrom: null,
    sharedItemsOpen: true,
    ...fields,
  };
}

const family = (p: KeykeeperPlanEnforced) =>
  ({ id: "org-1", name: "Rivera family", keykeeperPlan: p }) as unknown as Organization;

/**
 * The organization's Plan page while a payment for Families is under way: it
 * asks the server every few seconds, and when its window comes back into
 * focus, whether the payment has settled, and syncs once it has. Only the
 * asking is tested here: the page itself is the Plan view's.
 */
describe("KeykeeperOrganizationPlanComponent", () => {
  let fixture: ComponentFixture<KeykeeperOrganizationPlanComponent>;
  let api: MockProxy<ApiService>;
  let syncService: MockProxy<SyncService>;
  let organizations: BehaviorSubject<Organization[]>;

  async function render(p: KeykeeperPlanEnforced) {
    api = mock<ApiService>();
    syncService = mock<SyncService>();
    syncService.fullSync.mockResolvedValue(true);
    organizations = new BehaviorSubject<Organization[]>([family(p)]);
    const organizationService = mock<OrganizationService>();
    organizationService.organizations$.mockReturnValue(organizations);
    await TestBed.configureTestingModule({
      imports: [KeykeeperOrganizationPlanComponent],
      providers: [
        { provide: ApiService, useValue: api },
        { provide: SyncService, useValue: syncService },
        { provide: OrganizationService, useValue: organizationService },
        { provide: AccountService, useValue: mockAccountServiceWith(USER) },
        {
          provide: ActivatedRoute,
          useValue: { paramMap: of(convertToParamMap({ organizationId: "org-1" })) },
        },
      ],
    })
      .overrideComponent(KeykeeperOrganizationPlanComponent, { set: { imports: [], template: "" } })
      .compileComponents();
    fixture = TestBed.createComponent(KeykeeperOrganizationPlanComponent);
    fixture.detectChanges();
  }

  const asked = () =>
    api.send.mock.calls.filter(
      ([method, path]) => method === "GET" && path === "/keykeeper/plan?organization=org-1",
    ).length;

  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    fixture?.destroy();
    jest.useRealTimers();
  });

  it("asks every few seconds while the payment is under way, and syncs once it has settled", async () => {
    await render(plan({ familiesPending: true }));
    api.send.mockResolvedValue({ ...plan({}), familiesPending: true });

    await jest.advanceTimersByTimeAsync(FAMILIES_PENDING_CHECK_MS);
    expect(asked()).toBe(1);
    expect(syncService.fullSync).not.toHaveBeenCalled();

    // Settled: the plan is Families, paid for, with nothing under way.
    api.send.mockResolvedValue({ ...plan({ state: "active" }) });
    await jest.advanceTimersByTimeAsync(FAMILIES_PENDING_CHECK_MS);
    expect(asked()).toBe(2);
    expect(syncService.fullSync).toHaveBeenCalledWith(true);

    // The sync brings the plan as it is: the page stops asking.
    organizations.next([family(plan({ state: "active" }))]);
    fixture.detectChanges();
    await jest.advanceTimersByTimeAsync(3 * FAMILIES_PENDING_CHECK_MS);
    expect(asked()).toBe(2);
  });

  it("asks when its window comes back into focus", async () => {
    await render(plan({ familiesPending: true }));
    api.send.mockResolvedValue({ ...plan({ state: "active" }) });

    window.dispatchEvent(new Event("focus"));
    await jest.advanceTimersByTimeAsync(0);
    expect(asked()).toBe(1);
    expect(syncService.fullSync).toHaveBeenCalledWith(true);
  });

  it("keeps asking when the server can't be asked", async () => {
    await render(plan({ familiesPending: true }));
    api.send.mockRejectedValue(new Error("offline"));

    await jest.advanceTimersByTimeAsync(2 * FAMILIES_PENDING_CHECK_MS);
    expect(asked()).toBe(2);
    expect(syncService.fullSync).not.toHaveBeenCalled();
  });

  it("asks nothing when no payment is under way", async () => {
    await render(plan({}));

    await jest.advanceTimersByTimeAsync(3 * FAMILIES_PENDING_CHECK_MS);
    window.dispatchEvent(new Event("focus"));
    await jest.advanceTimersByTimeAsync(0);
    expect(asked()).toBe(0);
  });
});
