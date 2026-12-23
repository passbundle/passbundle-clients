// Keykeeper: the prompt over the vault for an open recovery or deletion request,
// and the fix it shows right after canceling one (DESIGN.md, "Notices and Cancel",
// "On every signed-in device", "After a Cancel, the fix for what it shows",
// "Release and Cancel", and "Deleting an account").

import { ChangeDetectionStrategy, Component, computed, inject, signal } from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import { FormControl, ReactiveFormsModule } from "@angular/forms";
import { startWith } from "rxjs";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { KeykeeperLocationSource } from "@bitwarden/common/auth/keykeeper/new-device-check";
import {
  KeykeeperAfterCancelAction,
  KeykeeperAfterCancelWords,
  keykeeperAfterCancelWords,
  keykeeperCancelRecoveryRequest,
  KeykeeperWaitingRecoveryRequest,
  keykeeperWaitingRecoveryWords,
} from "@bitwarden/common/auth/keykeeper/recovery-waiting";
import { keykeeperSignOutDevice } from "@bitwarden/common/auth/keykeeper/sign-ins";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { plainErrorMessage } from "@bitwarden/common/platform/keykeeper/plain-errors";
import {
  AsyncActionsModule,
  ButtonModule,
  CenterPositionStrategy,
  CheckboxModule,
  DIALOG_DATA,
  DialogModule,
  DialogRef,
  DialogService,
  FormFieldModule,
  LinkModule,
  ToastService,
  TypographyModule,
} from "@bitwarden/components";
import { I18nPipe } from "@bitwarden/ui-common";

export type KeykeeperRecoveryPromptDialogData =
  | {
      mode?: "waiting";
      request: KeykeeperWaitingRecoveryRequest;
      source: KeykeeperLocationSource | null;
    }
  | {
      mode: "after-cancel";
      afterCancel: KeykeeperAfterCancelWords;
      deviceIdentifier: string | null;
    };

export type KeykeeperRecoveryPromptDialogResult =
  | { outcome: "its-me" }
  | { outcome: "dismissed" }
  | { outcome: "gone" }
  | {
      outcome: "canceled";
      fixAction: KeykeeperAfterCancelAction | "signed-out-here" | null;
      rotateKey: boolean;
    };

function refusalText(error: unknown): string {
  if (error instanceof ErrorResponse) {
    const single = error.getSingleMessage();
    if (typeof single === "string" && single.trim() !== "") {
      return single;
    }
    if (typeof error.message === "string" && error.message.trim() !== "") {
      return error.message;
    }
  }
  return plainErrorMessage(error);
}

@Component({
  selector: "auth-keykeeper-recovery-prompt-dialog",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AsyncActionsModule,
    ButtonModule,
    CheckboxModule,
    DialogModule,
    FormFieldModule,
    I18nPipe,
    LinkModule,
    ReactiveFormsModule,
    TypographyModule,
  ],
  template: `
    <bit-dialog dialogSize="default" data-testid="keykeeper-recovery-prompt">
      <span bitDialogTitle data-testid="keykeeper-recovery-prompt-title">{{ dialogTitle() }}</span>

      <ng-container bitDialogContent>
        @if (afterCancel(); as fix) {
          @if (fix.fixSentence) {
            <p
              bitTypography="body1"
              class="tw-mb-3"
              data-testid="keykeeper-recovery-after-cancel-fix"
            >
              {{ fix.fixSentence }}
            </p>
          }

          @if (fix.afterReleaseSentence) {
            <div
              [class.tw-border-t]="fix.fixSentence != null"
              [class.tw-border-solid]="fix.fixSentence != null"
              [class.tw-border-border-base]="fix.fixSentence != null"
              [class.tw-pt-4]="fix.fixSentence != null"
              [class.tw-mt-4]="fix.fixSentence != null"
              data-testid="keykeeper-recovery-after-release"
            >
              <p
                bitTypography="body2"
                class="tw-mb-3 tw-text-fg-body"
                data-testid="keykeeper-recovery-after-release-text"
              >
                {{ fix.afterReleaseSentence }}
              </p>
              <bit-form-control disableMargin>
                <input
                  id="recovery-prompt_checkbox_rotate-key"
                  data-testid="keykeeper-recovery-rotate-key"
                  type="checkbox"
                  bitCheckbox
                  [formControl]="rotateKeyControl"
                />
                <bit-label>{{
                  (fix.fixSentence != null
                    ? "keykeeperGettingBackInKeyChangeCheckbox"
                    : "keykeeperRecoveryAfterCancelChangeKeyCheckbox"
                  ) | i18n
                }}</bit-label>
              </bit-form-control>
            </div>
          }
        } @else if (waitingRequest(); as req) {
          @if (waitingWords(); as w) {
            <p bitTypography="body1" class="tw-mb-3" data-testid="keykeeper-recovery-prompt-lead">
              {{ w.lead }}
            </p>

            @if (w.device != null || req.location != null || req.ipAddress != null) {
              <dl class="tw-mb-3">
                @if (w.device != null) {
                  <dt class="tw-font-medium">{{ "keykeeperApproveSignInDevice" | i18n }}</dt>
                  <dd class="tw-mb-2" data-testid="keykeeper-recovery-prompt-device">
                    {{ w.device }}
                  </dd>
                }
                @if (req.location != null || (locationSource() != null && req.ipAddress != null)) {
                  <dt class="tw-font-medium">{{ "keykeeperApproveSignInWhere" | i18n }}</dt>
                  <dd class="tw-mb-2" data-testid="keykeeper-recovery-prompt-where">
                    {{ req.location ?? ("keykeeperApproveSignInUnknownLocation" | i18n) }}
                    @if (req.ipAddress) {
                      <span class="tw-text-muted">({{ req.ipAddress }})</span>
                    }
                  </dd>
                } @else if (req.ipAddress != null) {
                  <dt class="tw-font-medium">{{ "keykeeperApproveSignInAddress" | i18n }}</dt>
                  <dd class="tw-mb-2" data-testid="keykeeper-recovery-prompt-address">
                    {{ req.ipAddress }}
                  </dd>
                }
              </dl>
            }

            @if (w.whenEnds) {
              <p bitTypography="body1" class="tw-mb-3" data-testid="keykeeper-recovery-prompt-when">
                {{ w.whenEnds }}
              </p>
            }

            @if (w.endsTwoStep) {
              <p
                bitTypography="body1"
                class="tw-mb-3"
                data-testid="keykeeper-recovery-prompt-ends-two-step"
              >
                {{ w.endsTwoStep }}
              </p>
            }

            @if (w.policyNote) {
              <p
                bitTypography="body2"
                class="tw-mb-3 tw-text-fg-body-subtle"
                data-testid="keykeeper-recovery-prompt-policy"
              >
                {{ w.policyNote }}
              </p>
            }

            @if (locationSource(); as src) {
              @if (req.location) {
                <p
                  class="tw-mb-0 tw-text-xs tw-text-muted"
                  data-testid="keykeeper-recovery-prompt-location-credit"
                >
                  @if (src.url) {
                    <a bitLink [href]="src.url" target="_blank" rel="noreferrer">{{ src.name }}</a>
                  } @else {
                    {{ src.name }}
                  }
                </p>
              }
            }
          }
        }

        @if (error(); as err) {
          <p
            class="tw-mt-3 tw-mb-0 tw-text-sm tw-text-danger"
            role="alert"
            data-testid="keykeeper-recovery-prompt-error"
          >
            {{ err }}
          </p>
        }
      </ng-container>

      <ng-container bitDialogFooter>
        @if (afterCancel(); as fix) {
          @if (fix.fixAction != null && fix.fixButtonLabel != null) {
            <button
              id="recovery-prompt_button_after-cancel-fix"
              data-testid="keykeeper-recovery-after-cancel-action"
              bitButton
              type="button"
              buttonType="primary"
              [bitAction]="runFixAction"
            >
              {{ fix.fixButtonLabel }}
            </button>
          } @else if (fix.afterReleaseSentence != null) {
            <button
              id="recovery-prompt_button_change-key"
              data-testid="keykeeper-recovery-after-cancel-change-key"
              bitButton
              type="button"
              buttonType="primary"
              [disabled]="!rotateKeyTicked()"
              (click)="confirmKeyChangeOnly()"
            >
              {{ "keykeeperRecoveryAfterCancelChangeKeyButton" | i18n }}
            </button>
          }
          <button
            id="recovery-prompt_button_after-cancel-close"
            data-testid="keykeeper-recovery-after-cancel-close"
            bitButton
            type="button"
            buttonType="secondary"
            (click)="closeAfterCancel()"
          >
            {{ "keykeeperRecoveryClose" | i18n }}
          </button>
        } @else if (waitingWords(); as w) {
          @if (w.cancelLabel != null) {
            <button
              id="recovery-prompt_button_cancel"
              data-testid="keykeeper-recovery-prompt-cancel"
              bitButton
              type="button"
              [buttonType]="isDeleteRequest() ? 'primary' : 'danger'"
              [bitAction]="cancelRequest"
            >
              {{ w.cancelLabel }}
            </button>
            <button
              id="recovery-prompt_button_its-me"
              data-testid="keykeeper-recovery-prompt-its-me"
              bitButton
              type="button"
              buttonType="secondary"
              (click)="itsMe()"
            >
              {{ "keykeeperRecoveryItsMe" | i18n }}
            </button>
          } @else {
            <button
              id="recovery-prompt_button_policy-close"
              data-testid="keykeeper-recovery-prompt-close"
              bitButton
              type="button"
              buttonType="secondary"
              (click)="closePolicyPrompt()"
            >
              {{ "keykeeperRecoveryClose" | i18n }}
            </button>
          }
        }
      </ng-container>
    </bit-dialog>
  `,
})
export class KeykeeperRecoveryPromptDialogComponent {
  private readonly data = inject<KeykeeperRecoveryPromptDialogData>(DIALOG_DATA);
  private readonly dialogRef = inject<DialogRef<KeykeeperRecoveryPromptDialogResult>>(DialogRef);
  private readonly apiService = inject(ApiService);
  private readonly i18nService = inject(I18nService);
  private readonly toastService = inject(ToastService, { optional: true });

  private readonly translate = (key: string, ...args: string[]): string =>
    this.i18nService.t(key, ...args);

  protected readonly afterCancel = signal<KeykeeperAfterCancelWords | null>(
    this.data.mode === "after-cancel" ? this.data.afterCancel : null,
  );
  private readonly deviceIdentifier = signal<string | null>(
    this.data.mode === "after-cancel"
      ? this.data.deviceIdentifier
      : this.data.request.deviceIdentifier,
  );

  protected readonly error = signal<string | null>(null);

  protected readonly rotateKeyControl = new FormControl<boolean>(
    this.data.mode === "after-cancel" ? this.data.afterCancel.rotateKeyDefault : false,
    { nonNullable: true },
  );
  protected readonly rotateKeyTicked = toSignal(
    this.rotateKeyControl.valueChanges.pipe(startWith(this.rotateKeyControl.value)),
    { initialValue: this.rotateKeyControl.value },
  );

  protected readonly waitingRequest = computed(() =>
    this.data.mode === "after-cancel" ? null : this.data.request,
  );

  protected readonly locationSource = computed(() =>
    this.data.mode === "after-cancel" ? null : this.data.source,
  );

  protected readonly isDeleteRequest = computed(() => this.waitingRequest()?.kind === "delete");

  protected readonly waitingWords = computed(() => {
    const req = this.waitingRequest();
    if (req == null) {
      return null;
    }
    return keykeeperWaitingRecoveryWords(req, this.translate, this.i18nService.translationLocale);
  });

  protected readonly dialogTitle = computed(
    () => this.afterCancel()?.title ?? this.waitingWords()?.title ?? "",
  );

  static open(dialogService: DialogService, data: KeykeeperRecoveryPromptDialogData) {
    return dialogService.open<
      KeykeeperRecoveryPromptDialogResult,
      KeykeeperRecoveryPromptDialogData
    >(KeykeeperRecoveryPromptDialogComponent, {
      data,
      positionStrategy: new CenterPositionStrategy(),
      disableClose: true,
    });
  }

  protected itsMe(): void {
    void this.dialogRef.close({ outcome: "its-me" });
  }

  protected closePolicyPrompt(): void {
    void this.dialogRef.close({ outcome: "dismissed" });
  }

  protected readonly cancelRequest = async (): Promise<void> => {
    const req = this.waitingRequest();
    if (req == null) {
      return;
    }
    this.error.set(null);
    try {
      const canceled = await keykeeperCancelRecoveryRequest(this.apiService, req.id);
      this.deviceIdentifier.set(canceled.deviceIdentifier ?? req.deviceIdentifier);
      const fix = keykeeperAfterCancelWords(
        {
          kind: canceled.kind || req.kind,
          device: canceled.device ?? req.device,
          afterRelease: canceled.afterRelease,
        },
        this.translate,
      );
      if (fix == null) {
        void this.dialogRef.close({
          outcome: "canceled",
          fixAction: null,
          rotateKey: false,
        });
        return;
      }
      this.rotateKeyControl.setValue(fix.rotateKeyDefault);
      this.afterCancel.set(fix);
    } catch (e) {
      if (e instanceof ErrorResponse && e.statusCode === 404) {
        this.toastService?.showToast({
          variant: "info",
          message: refusalText(e),
        });
        void this.dialogRef.close({ outcome: "gone" });
        return;
      }
      this.error.set(refusalText(e));
    }
  };

  protected readonly runFixAction = async (): Promise<void> => {
    const fix = this.afterCancel();
    if (fix?.fixAction == null) {
      return;
    }
    this.error.set(null);
    const rotateKey = fix.afterReleaseSentence != null && this.rotateKeyControl.value;
    const targetDeviceId = this.deviceIdentifier();

    if (fix.fixAction === "sign-out-device" && targetDeviceId != null) {
      try {
        await keykeeperSignOutDevice(this.apiService, targetDeviceId);
      } catch (e) {
        this.error.set(refusalText(e));
        return;
      }
      this.toastService?.showToast({
        variant: "success",
        message: this.i18nService.t("keykeeperDeviceSignedOut", fix.deviceName),
      });
      void this.dialogRef.close({
        outcome: "canceled",
        fixAction: "signed-out-here",
        rotateKey,
      });
      return;
    }

    void this.dialogRef.close({
      outcome: "canceled",
      fixAction: fix.fixAction,
      rotateKey,
    });
  };

  protected confirmKeyChangeOnly(): void {
    void this.dialogRef.close({
      outcome: "canceled",
      fixAction: null,
      rotateKey: this.rotateKeyControl.value,
    });
  }

  protected closeAfterCancel(): void {
    void this.dialogRef.close({
      outcome: "canceled",
      fixAction: null,
      rotateKey: false,
    });
  }
}
