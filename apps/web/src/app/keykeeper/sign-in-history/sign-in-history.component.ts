// Keykeeper: Settings, Security, "Sign-in history" in the web vault
// (DESIGN.md, "Sign-in history and 'This wasn't me'", "Where it's shown"). The
// extension's Settings opens it in a tab, and the recovery notices' "This
// wasn't me" comes here. Above the history, "Signed in now": every device
// with a session now, however long ago it signed in, with when it signed in
// and was last used. Each other device there, and each row of a device
// signed in now, has "Sign out this device", asked first as the Devices page
// asks it. This device is signed out from the account menu instead. The
// history is newest first, one sentence a row, with the location database's
// credit once under it.

import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  OnInit,
  signal,
} from "@angular/core";

import { keykeeperSignOutDeviceAsked } from "@bitwarden/angular/auth/device-management/keykeeper-device-sign-out";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import {
  KeykeeperSignInHistory,
  keykeeperSignInHistory,
  keykeeperSignInRowWords,
  keykeeperSignInWhenWords,
} from "@bitwarden/common/auth/keykeeper/sign-ins";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { plainErrorMessage } from "@bitwarden/common/platform/keykeeper/plain-errors";
import {
  ButtonModule,
  CalloutModule,
  DialogService,
  IconModule,
  LinkModule,
  SectionComponent,
  SectionHeaderComponent,
  ToastService,
  TypographyModule,
} from "@bitwarden/components";
import { I18nPipe } from "@bitwarden/ui-common";

@Component({
  selector: "app-keykeeper-sign-in-history",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ButtonModule,
    CalloutModule,
    I18nPipe,
    IconModule,
    LinkModule,
    SectionComponent,
    SectionHeaderComponent,
    TypographyModule,
  ],
  template: `
    <div data-testid="keykeeper-sign-in-history">
      @if (loading()) {
        <div
          class="tw-flex tw-items-center tw-justify-center tw-py-8"
          data-testid="sign-in-history-loading"
        >
          <bit-icon
            name="bwi-spinner"
            class="bwi-spin bwi-2x"
            [ariaLabel]="'loading' | i18n"
          ></bit-icon>
        </div>
      } @else if (loadError(); as sentence) {
        <bit-callout type="danger" [title]="null" data-testid="sign-in-history-error">
          {{ sentence }}
        </bit-callout>
      } @else {
        <bit-section data-testid="sign-in-history-signed-in-section">
          <bit-section-header>
            <h2 bitTypography="h2">{{ "keykeeperSignInHistorySignedInNow" | i18n }}</h2>
          </bit-section-header>

          @if (devices().length === 0) {
            <p bitTypography="body1" data-testid="sign-in-history-none-signed-in">
              {{ "keykeeperSignInHistoryNoneSignedIn" | i18n }}
            </p>
          } @else {
            <ul class="tw-m-0 tw-flex tw-list-none tw-flex-col tw-gap-3 tw-p-0">
              @for (entry of devices(); track entry.device.deviceIdentifier) {
                <li
                  class="tw-rounded-lg tw-border tw-border-solid tw-border-border-base tw-p-4"
                  data-testid="sign-in-history-device"
                >
                  <p bitTypography="body1" class="tw-mb-1 tw-font-medium">
                    <span data-testid="sign-in-history-device-name">{{ entry.name }}</span>
                    @if (entry.device.thisDevice) {
                      <span
                        class="tw-ms-2 tw-text-sm tw-font-normal tw-text-muted"
                        data-testid="sign-in-history-this-device"
                        >{{ "keykeeperSignInHistoryThisDevice" | i18n }}</span
                      >
                    }
                  </p>
                  @if (entry.signedIn) {
                    <p
                      bitTypography="body2"
                      class="tw-mb-0"
                      data-testid="sign-in-history-device-signed-in"
                    >
                      {{ entry.signedIn }}
                    </p>
                  }
                  @if (entry.lastUsed) {
                    <p
                      bitTypography="body2"
                      class="tw-mb-0"
                      data-testid="sign-in-history-device-last-used"
                    >
                      {{ entry.lastUsed }}
                    </p>
                  }
                  @if (entry.device.thisDevice) {
                    <p
                      bitTypography="body2"
                      class="tw-mb-0 tw-mt-2 tw-text-muted"
                      data-testid="sign-in-history-use-log-out"
                    >
                      {{ "keykeeperSignOutUseLogOut" | i18n }}
                    </p>
                  } @else if (entry.device.canSignOut) {
                    <button
                      type="button"
                      bitButton
                      buttonType="secondary"
                      size="small"
                      class="tw-mt-2"
                      data-testid="sign-in-history-device-sign-out"
                      [disabled]="busy()"
                      (click)="signOut(entry.device.deviceIdentifier, entry.name)"
                    >
                      {{ "keykeeperSignInHistorySignOutThisDevice" | i18n }}
                    </button>
                  }
                </li>
              }
            </ul>
          }
        </bit-section>

        <bit-section disableMargin data-testid="sign-in-history-list-section">
          <bit-section-header>
            <h2 bitTypography="h2">{{ "keykeeperSignInHistorySignIns" | i18n }}</h2>
          </bit-section-header>

          @if (rows().length === 0) {
            <p bitTypography="body1" data-testid="sign-in-history-none">
              {{ "keykeeperSignInHistoryNone" | i18n }}
            </p>
          } @else {
            <ul class="tw-m-0 tw-flex tw-list-none tw-flex-col tw-gap-2 tw-p-0">
              @for (entry of rows(); track entry.row.id) {
                <li
                  class="tw-flex tw-flex-wrap tw-items-center tw-gap-2 tw-rounded-lg tw-border tw-border-solid tw-border-border-base tw-p-3"
                  data-testid="sign-in-history-row"
                >
                  <span bitTypography="body2" data-testid="sign-in-history-row-words">{{
                    entry.words
                  }}</span>
                  @if (entry.row.thisDevice) {
                    <span
                      class="tw-text-sm tw-text-muted"
                      data-testid="sign-in-history-row-this-device"
                      >{{ "keykeeperSignInHistoryThisDevice" | i18n }}</span
                    >
                  } @else if (entry.signOutId; as identifier) {
                    <button
                      type="button"
                      bitLink
                      data-testid="sign-in-history-row-sign-out"
                      [disabled]="busy()"
                      (click)="signOut(identifier, entry.name)"
                    >
                      {{ "keykeeperSignInHistorySignOutThisDevice" | i18n }}
                    </button>
                  }
                </li>
              }
            </ul>
          }

          @if (credit(); as src) {
            <p
              class="tw-mb-0 tw-mt-2 tw-text-xs tw-text-muted"
              data-testid="sign-in-history-location-credit"
            >
              @if (src.url) {
                <a bitLink [href]="src.url" target="_blank" rel="noreferrer">{{ src.name }}</a>
              } @else {
                {{ src.name }}
              }
            </p>
          }

          @if (keptLine(); as line) {
            <p bitTypography="body2" class="tw-mb-0 tw-mt-2" data-testid="sign-in-history-kept">
              {{ line }}
            </p>
          }
        </bit-section>
      }
    </div>
  `,
})
export class KeykeeperSignInHistoryComponent implements OnInit {
  private readonly apiService = inject(ApiService);
  private readonly dialogService = inject(DialogService);
  private readonly i18nService = inject(I18nService);
  private readonly toastService = inject(ToastService);

  protected readonly loading = signal(true);
  protected readonly loadError = signal<string | null>(null);
  protected readonly history = signal<KeykeeperSignInHistory | null>(null);
  protected readonly busy = signal(false);

  private readonly translate = (key: string, ...args: string[]): string =>
    this.i18nService.t(key, ...args);

  private deviceName(device: string | null): string {
    return device ?? this.i18nService.t("keykeeperRecoveryUnknownDevice");
  }

  private when(key: string, serverDate: string | null): string | null {
    const words = keykeeperSignInWhenWords(
      serverDate,
      this.translate,
      this.i18nService.translationLocale,
    );
    return words == null ? null : this.i18nService.t(key, words);
  }

  protected readonly devices = computed(() =>
    (this.history()?.signedIn ?? []).map((device) => ({
      device,
      name: this.deviceName(device.device),
      signedIn: this.when("keykeeperSignInHistorySignedInAt", device.signedIn),
      lastUsed: this.when("keykeeperSignInHistoryLastUsed", device.lastUsed),
    })),
  );

  protected readonly rows = computed(() =>
    (this.history()?.data ?? []).map((row) => ({
      row,
      name: this.deviceName(row.device),
      words: keykeeperSignInRowWords(row, this.translate, this.i18nService.translationLocale),
      // A device signed in now, other than this one, can be signed out from its row.
      signOutId: row.canSignOut && !row.thisDevice ? row.deviceIdentifier : null,
    })),
  );

  /** The location database's credit, once, when a row shows a place from it. */
  protected readonly credit = computed(() => {
    const history = this.history();
    return history?.locationSource != null && history.data.some((row) => row.location != null)
      ? history.locationSource
      : null;
  });

  protected readonly keptLine = computed(() => {
    const days = this.history()?.keptDays;
    return days == null ? null : this.i18nService.t("keykeeperSignInHistoryKept", String(days));
  });

  async ngOnInit(): Promise<void> {
    await this.load();
  }

  private async load(): Promise<void> {
    try {
      this.history.set(await keykeeperSignInHistory(this.apiService));
      this.loadError.set(null);
    } catch (e) {
      this.loadError.set(plainErrorMessage(e));
    } finally {
      this.loading.set(false);
    }
  }

  /**
   * "Sign out this device": asked first ("Sign out <device>?"), then the list
   * again, without it. Never this device: it has no such button.
   */
  protected async signOut(identifier: string, name: string): Promise<void> {
    if (this.busy()) {
      return;
    }
    this.busy.set(true);
    try {
      const signedOut = await keykeeperSignOutDeviceAsked(
        { displayName: name, identifier, isCurrentDevice: false },
        {
          apiService: this.apiService,
          dialogService: this.dialogService,
          i18nService: this.i18nService,
          toastService: this.toastService,
        },
      );
      if (signedOut) {
        await this.load();
      }
    } finally {
      this.busy.set(false);
    }
  }
}
