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

  /** Renders the page for a plan, with the server answering as `api` says by then. */
  async function render(p: KeykeeperPlanEnforced) {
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

  const asked = (how: "look" | "read" = "look") =>
    api.send.mock.calls.filter(([method, path]) =>
      how === "look"
        ? method === "POST" && path === "/keykeeper/plan/look"
        : method === "GET" && path === "/keykeeper/plan?organization=org-1",
    ).length;

  beforeEach(() => {
    jest.useFakeTimers();
    api = mock<ApiService>();
    syncService = mock<SyncService>();
    syncService.fullSync.mockResolvedValue(true);
  });

  afterEach(() => {
    fixture?.destroy();
    jest.useRealTimers();
  });

  it("asks at once and every few seconds while the payment is under way, has the server ask the provider, and syncs once and stops when it has settled", async () => {
    api.send.mockResolvedValue({ ...plan({}), familiesPending: true });
    await render(plan({ familiesPending: true }));
    await jest.advanceTimersByTimeAsync(0);
    expect(asked()).toBe(1);
    expect(api.send).toHaveBeenCalledWith(
      "POST",
      "/keykeeper/plan/look",
      { organization: "org-1" },
      true,
      true,
    );

    await jest.advanceTimersByTimeAsync(FAMILIES_PENDING_CHECK_MS);
    expect(asked()).toBe(2);
    expect(syncService.fullSync).not.toHaveBeenCalled();

    // Settled: the plan is Families, paid for, with nothing under way.
    api.send.mockResolvedValue({ ...plan({ state: "active" }) });
    await jest.advanceTimersByTimeAsync(FAMILIES_PENDING_CHECK_MS);
    expect(asked()).toBe(3);
    expect(syncService.fullSync).toHaveBeenCalledWith(true);

    // It stops asking, even before the sync brings the plan as it is.
    await jest.advanceTimersByTimeAsync(3 * FAMILIES_PENDING_CHECK_MS);
    expect(asked()).toBe(3);
    organizations.next([family(plan({ state: "active" }))]);
    fixture.detectChanges();
    await jest.advanceTimersByTimeAsync(3 * FAMILIES_PENDING_CHECK_MS);
    expect(asked()).toBe(3);
  });

  it("asks when its window comes back into focus", async () => {
    api.send.mockResolvedValue({ ...plan({}), familiesPending: true });
    await render(plan({ familiesPending: true }));
    await jest.advanceTimersByTimeAsync(0);
    expect(asked()).toBe(1);

    api.send.mockResolvedValue({ ...plan({ state: "active" }) });
    window.dispatchEvent(new Event("focus"));
    await jest.advanceTimersByTimeAsync(0);
    expect(asked()).toBe(2);
    expect(syncService.fullSync).toHaveBeenCalledWith(true);
  });

  it("reads what the server has, for someone who can't pay", async () => {
    api.send.mockResolvedValue({ ...plan({}), familiesPending: true });
    await render(plan({ familiesPending: true, canPay: false }));
    await jest.advanceTimersByTimeAsync(0);
    expect(asked("read")).toBe(1);
    expect(asked("look")).toBe(0);
  });

  it("keeps asking when the server can't be asked", async () => {
    api.send.mockRejectedValue(new Error("offline"));
    await render(plan({ familiesPending: true }));

    await jest.advanceTimersByTimeAsync(2 * FAMILIES_PENDING_CHECK_MS);
    expect(asked()).toBe(3);
    expect(syncService.fullSync).not.toHaveBeenCalled();
  });

  it("syncs once and stops when the plan is no longer theirs to see", async () => {
    api.send.mockRejectedValue(Object.assign(new Error("Plan not found"), { statusCode: 404 }));
    await render(plan({ familiesPending: true }));

    await jest.advanceTimersByTimeAsync(0);
    expect(syncService.fullSync).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(3 * FAMILIES_PENDING_CHECK_MS);
    expect(asked()).toBe(1);
    expect(syncService.fullSync).toHaveBeenCalledTimes(1);
  });

  it("asks nothing when no payment is under way", async () => {
    await render(plan({}));

    await jest.advanceTimersByTimeAsync(3 * FAMILIES_PENDING_CHECK_MS);
    window.dispatchEvent(new Event("focus"));
    await jest.advanceTimersByTimeAsync(0);
    expect(asked()).toBe(0);
    expect(asked("read")).toBe(0);
  });
});
