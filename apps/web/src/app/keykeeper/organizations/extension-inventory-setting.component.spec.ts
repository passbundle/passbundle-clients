import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { mock } from "jest-mock-extended";

import { OrgExtensionInventorySetting } from "@bitwarden/admin-console/common";
import { DialogService, ToastService } from "@bitwarden/components";

import { KeykeeperMspApiService } from "../msp/msp-api.service";

import { KeykeeperExtensionInventorySettingComponent } from "./extension-inventory-setting.component";

const ACME = "11111111-2222-3333-4444-555555555555";
const BAKER = "66666666-7777-8888-9999-000000000000";

/** A promise this test settles when it chooses. */
function later<T>() {
  let settle!: (value: T) => void;
  const promise = new Promise<T>((resolve) => (settle = resolve));
  return { promise, settle };
}

/** Lets promises already settled run their callbacks. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

type View = {
  setting: () => OrgExtensionInventorySetting | null;
  form: { controls: { enabled: { value: boolean; setValue(v: boolean): void } } };
  save(): Promise<void>;
};

function setUp() {
  const api = mock<KeykeeperMspApiService>();
  const dialogService = mock<DialogService>();
  const toastService = mock<ToastService>();
  const organizationId = signal(ACME);
  const loads = new Map<string, ReturnType<typeof later<OrgExtensionInventorySetting>>>();
  api.getOrgExtensionInventory.mockImplementation((id) => {
    const load = later<OrgExtensionInventorySetting>();
    loads.set(id, load);
    return load.promise;
  });
  const card = TestBed.runInInjectionContext(
    () => new KeykeeperExtensionInventorySettingComponent(api, dialogService, toastService),
  );
  // The organization the card is for, as its page gives it, and changes.
  (card as unknown as { organizationId: () => string }).organizationId = organizationId;
  TestBed.tick();
  return { card: card as unknown as View, api, dialogService, organizationId, loads };
}

const on: OrgExtensionInventorySetting = { enabled: true, msp: null };
const off: OrgExtensionInventorySetting = { enabled: false, msp: null };

// Keykeeper: an organization's "Browser extensions on computers" (DESIGN.md, "Browser extension
// management"), on a page that moves from one organization to another.
describe("KeykeeperExtensionInventorySettingComponent", () => {
  afterEach(() => jest.restoreAllMocks());

  it("shows only the organization it's on, whichever answer comes last", async () => {
    const { card, organizationId, loads } = setUp();
    organizationId.set(BAKER);
    TestBed.tick();
    expect(card.setting()).toBeNull();
    loads.get(BAKER)!.settle(off);
    await settled();
    loads.get(ACME)!.settle({ enabled: true, msp: { id: "msp", name: "Northwind IT" } });
    await settled();
    expect(card.setting()).toEqual(off);
    expect(card.form.controls.enabled.value).toBe(false);
  });

  it("saves nothing from a confirmation opened for the organization before", async () => {
    const { card, api, dialogService, organizationId, loads } = setUp();
    loads.get(ACME)!.settle(on);
    await settled();
    const confirm = later<boolean>();
    dialogService.openSimpleDialog.mockReturnValue(confirm.promise);
    card.form.controls.enabled.setValue(false);
    const saving = card.save();
    organizationId.set(BAKER);
    TestBed.tick();
    loads.get(BAKER)!.settle(on);
    await settled();
    confirm.settle(true);
    await saving;
    expect(api.setOrgExtensionInventory).not.toHaveBeenCalled();
    expect(card.setting()).toEqual(on);
  });

  it("turns it off for the organization it's on, once confirmed", async () => {
    const { card, api, dialogService, loads } = setUp();
    loads.get(ACME)!.settle(on);
    await settled();
    dialogService.openSimpleDialog.mockResolvedValue(true);
    api.setOrgExtensionInventory.mockResolvedValue(off);
    card.form.controls.enabled.setValue(false);
    await card.save();
    expect(api.setOrgExtensionInventory).toHaveBeenCalledWith(ACME, false);
    expect(card.setting()).toEqual(off);
  });
});
