import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  input,
  output,
  signal,
} from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { FormControl } from "@angular/forms";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { translateWith } from "@bitwarden/common/billing/keykeeper/plan-words";
import { FileDownloadService } from "@bitwarden/common/platform/abstractions/file-download/file-download.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { plainErrorMessage } from "@bitwarden/common/platform/keykeeper/plain-errors";
import { DialogService, ToastService } from "@bitwarden/components";

import { SharedModule } from "../../shared";

import {
  ownCompanyChange,
  ownCompanyChoices,
  ownCompanyLine,
  setOwnCompany,
} from "./msp-own-company";
import {
  dayLabel,
  getMspSeats,
  getMspSeatsCsv,
  howBilled,
  monthLabel,
  MspSeats,
  proratedText,
  seatsCsvFile,
  WHAT_COUNTS,
} from "./msp-seats";

/**
 * Keykeeper: seats by client in the MSP console, for MSP admins who bill
 * each client for its own seats. Seats are billed by the day, so each
 * client's line is its seat-days and its prorated seats (seat-days over the
 * days in the month), with its peak beside them and today's in this month,
 * then the totals; and the same as a CSV file. See DESIGN.md, "Seats by
 * client". Where the server has it, also where the MSP's own company stands
 * this month, and which client that is (DESIGN.md, "An MSP's own company").
 */
@Component({
  selector: "app-keykeeper-msp-seats",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SharedModule],
  template: `
    @if (seats(); as s) {
      <section class="tw-mt-8" aria-label="Seats" data-testid="msp-seats">
        <h2 bitTypography="h3">Seats</h2>
        <p bitTypography="body2" data-testid="msp-seats-what-counts">{{ whatCounts }}</p>
        <p bitTypography="body2" data-testid="msp-seats-how-billed">{{ billed(s) }}</p>
        @if (ownLine(); as line) {
          <p bitTypography="body2" data-testid="msp-seats-own-company">{{ line }}</p>
        }
        @if (s.ownCompany && s.thisMonth) {
          <form class="tw-mb-4 tw-flex tw-flex-wrap tw-items-end tw-gap-4" (submit)="save($event)">
            <bit-form-field disableMargin class="tw-w-72 tw-max-w-full">
              <bit-label>{{ "keykeeperMspOwnCompany" | i18n }}</bit-label>
              <select bitInput [formControl]="ownCompany">
                <option value="">{{ "keykeeperMspOwnNoCompany" | i18n }}</option>
                @for (c of choices(); track c.id) {
                  <option [value]="c.id">{{ c.name }}</option>
                }
              </select>
            </bit-form-field>
            <button
              bitButton
              buttonType="secondary"
              type="submit"
              [attr.aria-label]="'keykeeperMspOwnSave' | i18n"
              [disabled]="saving()"
            >
              {{ "save" | i18n }}
            </button>
          </form>
        }
        <div class="tw-flex tw-flex-wrap tw-items-end tw-gap-4">
          <bit-form-field disableMargin class="tw-w-72 tw-max-w-full">
            <bit-label>Month</bit-label>
            <select bitInput [formControl]="month">
              @for (m of s.months; track m) {
                <option [value]="m">{{ optionLabel(m) }}</option>
              }
            </select>
          </bit-form-field>
          <button
            bitButton
            buttonType="secondary"
            type="button"
            [disabled]="downloading()"
            (click)="download()"
          >
            Download CSV
          </button>
        </div>
        @if (s.clients.length === 0) {
          <p bitTypography="body2" class="tw-mt-4 tw-text-muted">
            No clients in {{ label(s.month) }}.
          </p>
        } @else {
          @if (s.thisMonth) {
            <p bitTypography="body2" class="tw-mt-4" data-testid="msp-seats-through">
              So far, through {{ day(s.through) }}.
            </p>
          }
          <bit-table class="tw-mt-4">
            <ng-container header>
              <tr>
                <th bitCell>Client</th>
                <th bitCell>Seat-days</th>
                <th bitCell>Prorated seats</th>
                <th bitCell>Peak</th>
                @if (s.thisMonth) {
                  <th bitCell>Today</th>
                }
              </tr>
            </ng-container>
            <ng-template body>
              @for (c of s.clients; track c.id) {
                <tr bitRow [attr.data-testid]="'msp-seats-' + c.name">
                  <td bitCell>
                    {{ c.name }}
                    @if (!c.current) {
                      <span class="tw-text-muted"> (no longer a client)</span>
                    }
                    @if (c.paysDirectly) {
                      <span class="tw-text-muted" data-testid="msp-seats-pays-directly">
                        {{ "keykeeperMspSeatsPaysDirectly" | i18n }}
                      </span>
                    }
                  </td>
                  <td bitCell data-testid="msp-seats-seat-days">{{ c.seatDays }}</td>
                  <td bitCell data-testid="msp-seats-prorated">{{ prorated(c.prorated) }}</td>
                  <td bitCell data-testid="msp-seats-peak">{{ c.most }}</td>
                  @if (s.thisMonth) {
                    <td bitCell data-testid="msp-seats-today">{{ c.today ?? "-" }}</td>
                  }
                </tr>
              }
              <tr bitRow class="tw-font-semibold" data-testid="msp-seats-total">
                <td bitCell>Total</td>
                <td bitCell data-testid="msp-seats-seat-days">{{ s.totals.seatDays }}</td>
                <td bitCell data-testid="msp-seats-prorated">{{ prorated(s.totals.prorated) }}</td>
                <td bitCell data-testid="msp-seats-peak">{{ s.totals.most }}</td>
                @if (s.thisMonth) {
                  <td bitCell data-testid="msp-seats-today">{{ s.totals.today ?? 0 }}</td>
                }
              </tr>
            </ng-template>
          </bit-table>
        }
      </section>
    }
  `,
})
export class KeykeeperMspSeatsComponent {
  readonly mspId = input.required<string>();
  /** The MSP's own company changed, which is in its Activity. */
  readonly changed = output<void>();

  protected readonly seats = signal<MspSeats | null>(null);
  protected readonly thisMonth = signal<string | null>(null);
  protected readonly downloading = signal(false);
  protected readonly month = new FormControl("", { nonNullable: true });
  protected readonly ownCompany = new FormControl("", { nonNullable: true });
  protected readonly saving = signal(false);
  protected readonly ownLine = computed(() => {
    const seats = this.seats();
    return seats == null ? null : ownCompanyLine(seats, translateWith(this.i18nService));
  });
  protected readonly choices = computed(() => {
    const seats = this.seats();
    return seats == null ? [] : ownCompanyChoices(seats);
  });
  protected readonly whatCounts = WHAT_COUNTS;
  protected readonly label = monthLabel;
  protected readonly day = dayLabel;
  protected readonly billed = howBilled;
  protected readonly prorated = proratedText;

  constructor(
    private readonly apiService: ApiService,
    private readonly fileDownloadService: FileDownloadService,
    private readonly toastService: ToastService,
    private readonly dialogService: DialogService,
    private readonly i18nService: I18nService,
  ) {
    effect(() => {
      const id = this.mspId();
      void this.load(id);
    });
    this.month.valueChanges.pipe(takeUntilDestroyed()).subscribe((month) => {
      if (month !== "" && month !== this.seats()?.month) {
        void this.load(this.mspId(), month);
      }
    });
  }

  protected optionLabel(month: string) {
    const label = monthLabel(month);
    return month === this.thisMonth() ? `${label} (this month)` : label;
  }

  private async load(mspId: string, month?: string) {
    try {
      const seats = await getMspSeats(this.apiService, mspId, month);
      if (seats.thisMonth) {
        this.thisMonth.set(seats.month);
      }
      this.seats.set(seats);
      this.month.setValue(seats.month, { emitEvent: false });
      if (seats.thisMonth) {
        this.ownCompany.setValue(seats.ownCompany?.id ?? "");
      }
    } catch (e) {
      if (month == null) {
        // An older server, or someone who isn't an MSP admin: no section.
        this.seats.set(null);
        return;
      }
      this.month.setValue(this.seats()?.month ?? "", { emitEvent: false });
      this.toastService.showToast({
        variant: "error",
        message: plainErrorMessage(e),
      });
    }
  }

  /** Says what the change means for this month, and makes it once they agree. */
  protected async save(event: Event) {
    event.preventDefault();
    const seats = this.seats();
    const id = this.ownCompany.value;
    const current = seats?.ownCompany?.id ?? "";
    if (seats == null || id === current) {
      return;
    }
    const chosen = this.choices().find((c) => c.id === id) ?? null;
    const t = translateWith(this.i18nService);
    this.saving.set(true);
    try {
      const { title, content } = ownCompanyChange(seats, chosen, t);
      const confirmed = await this.dialogService.openSimpleDialog({
        title,
        content,
        acceptButtonText: this.i18nService.t("save"),
        type: "warning",
      });
      if (!confirmed) {
        this.ownCompany.setValue(current);
        return;
      }
      await setOwnCompany(this.apiService, this.mspId(), chosen?.id ?? null);
      this.toastService.showToast({
        variant: "success",
        message:
          chosen == null ? t("keykeeperMspOwnCleared") : t("keykeeperMspOwnMarked", chosen.name),
      });
      this.changed.emit();
      await this.load(this.mspId());
    } catch (e) {
      this.ownCompany.setValue(current);
      this.toastService.showToast({ variant: "error", message: plainErrorMessage(e) });
    } finally {
      this.saving.set(false);
    }
  }

  protected async download() {
    const month = this.seats()?.month;
    if (month == null) {
      return;
    }
    this.downloading.set(true);
    try {
      const csv = await getMspSeatsCsv(this.apiService, this.mspId(), month);
      this.fileDownloadService.download({
        fileName: `seats-${month}.csv`,
        blobData: seatsCsvFile(csv),
        blobOptions: { type: "text/csv;charset=utf-8" },
      });
    } catch (e) {
      this.toastService.showToast({
        variant: "error",
        message: plainErrorMessage(e),
      });
    } finally {
      this.downloading.set(false);
    }
  }
}
