import { ComponentFixture, TestBed } from "@angular/core/testing";
import { mock, MockProxy } from "jest-mock-extended";

import { MspClient, MspRole } from "@bitwarden/admin-console/common";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { translate } from "@bitwarden/common/billing/keykeeper/plan-messages.spec-util";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { DialogService, ToastService } from "@bitwarden/components";

import { KeykeeperClientBillingComponent } from "./client-billing.component";

/** Ours from brand/messages.en.json. A key that isn't there fails. */
const keykeeperI18n = {
  t: (key: string, ...values: string[]) => translate(key, ...values),
  translationLocale: "en-US",
};

function client(clientPays: boolean | null | undefined): MspClient {
  return {
    id: "org-1",
    name: "Acme Dental",
    createdAt: "2026-12-01T00:00:00Z",
    preset: "business",
    members: { confirmed: 3, accepted: 0, invited: 0, revoked: 0 },
    you: { memberId: "m-1", status: 2, type: 0 },
    ...(clientPays === undefined ? {} : { clientPays }),
  };
}

describe("KeykeeperClientBillingComponent", () => {
  let fixture: ComponentFixture<KeykeeperClientBillingComponent>;
  let api: MockProxy<ApiService>;
  let dialogs: MockProxy<DialogService>;
  let toasts: MockProxy<ToastService>;
  let changed: jest.Mock;

  afterEach(() => TestBed.resetTestingModule());

  async function settle() {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function render(role: MspRole, shown: MspClient) {
    api = mock<ApiService>();
    dialogs = mock<DialogService>();
    toasts = mock<ToastService>();
    changed = jest.fn();
    await TestBed.configureTestingModule({
      imports: [KeykeeperClientBillingComponent],
      providers: [
        { provide: ApiService, useValue: api },
        { provide: ToastService, useValue: toasts },
        { provide: I18nService, useValue: keykeeperI18n },
      ],
    })
      // SharedModule brings a DialogService of its own.
      .overrideProvider(DialogService, { useValue: dialogs })
      .compileComponents();
    fixture = TestBed.createComponent(KeykeeperClientBillingComponent);
    fixture.componentRef.setInput("mspId", "msp-1");
    fixture.componentRef.setInput("role", role);
    fixture.componentRef.setInput("client", shown);
    fixture.componentInstance.changed.subscribe(changed);
    await settle();
  }

  const select = () =>
    (fixture.nativeElement as HTMLElement).querySelector<HTMLSelectElement>(
      '[data-testid="msp-client-billing"] select',
    );

  async function choose(value: string) {
    select()!.value = value;
    select()!.dispatchEvent(new Event("change"));
    await settle();
  }

  it("shows the MSP's admins who pays, with both choices", async () => {
    await render("admin", client(false));
    expect(select()!.getAttribute("aria-label")).toBe("Who pays for Acme Dental");
    expect(Array.from(select()!.options).map((o) => o.textContent?.trim())).toEqual([
      "Billed to our pool",
      "The client pays directly",
    ]);
    expect(select()!.value).toBe("pool");
  });

  it("shows nothing to a technician, or where the server has no such choice", async () => {
    await render("technician", client(false));
    expect(select()).toBeNull();
    TestBed.resetTestingModule();
    await render("admin", client(null));
    expect(select()).toBeNull();
    TestBed.resetTestingModule();
    await render("admin", client(undefined));
    expect(select()).toBeNull();
  });

  it("says what a change means first, and changes nothing unless they agree", async () => {
    await render("admin", client(false));
    dialogs.openSimpleDialog.mockResolvedValue(false);
    await choose("client");
    expect(dialogs.openSimpleDialog).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Have Acme Dental pay directly?",
        acceptButtonText: "Have it pay directly",
        content: expect.stringContaining("Acme Dental's owners can see this change."),
      }),
    );
    expect(api.send).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
    expect(select()!.value).toBe("pool");
  });

  it("saves the change once they agree, says so, and has the console read the MSP again", async () => {
    await render("admin", client(true));
    expect(select()!.value).toBe("client");
    dialogs.openSimpleDialog.mockResolvedValue(true);
    await choose("pool");
    expect(dialogs.openSimpleDialog).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Bill Acme Dental to your pool?" }),
    );
    expect(api.send).toHaveBeenCalledWith(
      "PUT",
      "/keykeeper/msp/msp-1/clients/org-1/billing",
      { clientPays: false },
      true,
      false,
    );
    expect(toasts.showToast).toHaveBeenCalledWith({
      variant: "success",
      message: "Acme Dental is billed to your pool now.",
    });
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it("says why the server refused, and shows the setting that's still saved", async () => {
    await render("admin", client(false));
    dialogs.openSimpleDialog.mockResolvedValue(true);
    api.send.mockRejectedValue(
      new Error(
        "Acme Dental is marked as your own company, so it's billed to your pool. Choose another own company, or none, under Seats first.",
      ),
    );
    await choose("client");
    expect(toasts.showToast).toHaveBeenCalledWith(
      expect.objectContaining({
        variant: "error",
        message: expect.stringContaining("Acme Dental is marked as your own company"),
      }),
    );
    expect(changed).not.toHaveBeenCalled();
    expect(select()!.value).toBe("pool");
  });
});
