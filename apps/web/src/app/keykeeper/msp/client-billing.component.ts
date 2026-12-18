import { ChangeDetectionStrategy, Component, computed, input, output, signal } from "@angular/core";

import { MspClient, MspRole } from "@bitwarden/admin-console/common";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { Translate, translateWith } from "@bitwarden/common/billing/keykeeper/plan-words";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { plainErrorMessage } from "@bitwarden/common/platform/keykeeper/plain-errors";
import { DialogService, ToastService } from "@bitwarden/components";

import { SharedModule } from "../../shared";

import {
  billingChange,
  billingLabel,
  billingSaved,
  Payer,
  payerOf,
  payerWords,
  setClientBilling,
  showsBilling,
} from "./client-billing";

/**
 * Keykeeper: on a client's row in the MSP console, for the MSP's admins, who
 * pays for it: "Billed to our pool", the default, or "The client pays
 * directly" (DESIGN.md, "Who pays for a client"). The console says what a
 * change means before saving it. Technicians, and servers that don't enforce
 * plans, have no such choice, so nothing shows.
 */
@Component({
  selector: "app-keykeeper-client-billing",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SharedModule],
  template: `
    @if (payer(); as current) {
      <div class="tw-mt-1 tw-text-xs" data-testid="msp-client-billing">
        <select
          bitInput
          class="tw-min-w-48"
          [attr.aria-label]="label()"
          [value]="current"
          [disabled]="busy()"
          (change)="choose($event, current)"
        >
          <option value="pool">{{ words("pool") }}</option>
          <option value="client">{{ words("client") }}</option>
        </select>
      </div>
    }
  `,
})
export class KeykeeperClientBillingComponent {
  readonly mspId = input.required<string>();
  readonly role = input.required<MspRole>();
  readonly client = input.required<MspClient>();
  /** The setting changed: the console reads the MSP again, and its Activity has it. */
  readonly changed = output<void>();

  protected readonly busy = signal(false);

  /** Who pays now, where this person sees the choice; null otherwise. */
  protected readonly payer = computed(() =>
    showsBilling(this.role(), this.client()) ? payerOf(this.client()) : null,
  );
  protected readonly label = computed(() => billingLabel(this.client().name, this.t));

  /** Our sentences, read through the I18nService when they're asked for. */
  private readonly t: Translate = (key, ...values) =>
    translateWith(this.i18nService)(key, ...values);

  constructor(
    private readonly apiService: ApiService,
    private readonly dialogService: DialogService,
    private readonly toastService: ToastService,
    private readonly i18nService: I18nService,
  ) {}

  protected words(payer: Payer): string {
    return payerWords(payer, this.t);
  }

  protected async choose(event: Event, current: Payer) {
    const select = event.target as HTMLSelectElement;
    const to: Payer = select.value === "client" ? "client" : "pool";
    if (to === current) {
      return;
    }
    const name = this.client().name;
    const { title, content, accept } = billingChange(name, to, this.t);
    const confirmed = await this.dialogService.openSimpleDialog({
      title,
      content,
      acceptButtonText: accept,
      type: "warning",
    });
    if (!confirmed) {
      select.value = current;
      return;
    }
    this.busy.set(true);
    try {
      await setClientBilling(this.apiService, this.mspId(), this.client().id, to);
      this.toastService.showToast({ variant: "success", message: billingSaved(name, to, this.t) });
      this.changed.emit();
    } catch (e) {
      select.value = current;
      this.toastService.showToast({ variant: "error", message: plainErrorMessage(e) });
    } finally {
      this.busy.set(false);
    }
  }
}
