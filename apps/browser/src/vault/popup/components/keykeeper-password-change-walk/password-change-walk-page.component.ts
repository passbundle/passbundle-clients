import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  OnDestroy,
  OnInit,
  signal,
} from "@angular/core";
import { Router } from "@angular/router";
import { firstValueFrom } from "rxjs";

import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { getUserId } from "@bitwarden/common/auth/services/account.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
import { passwordChangeWebsite } from "@bitwarden/common/vault/keykeeper/password-change";
import {
  HandOffList,
  WALK_RESULT_TONES,
  WALK_RESULT_WORDS,
} from "@bitwarden/common/vault/keykeeper/password-change-hand-off";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import {
  AsyncActionsModule,
  BadgeComponent,
  ButtonModule,
  CalloutModule,
  ToastService,
  TypographyModule,
} from "@bitwarden/components";
import { I18nPipe } from "@bitwarden/ui-common";
import { PasswordRepromptService } from "@bitwarden/vault";

import {
  PASSWORD_CHANGE_START,
  PASSWORD_CHANGE_WALK,
  PASSWORD_CHANGE_WALK_END,
  PASSWORD_CHANGE_WALK_SKIP,
  StartAnswer,
  StartRefusal,
  WalkState,
} from "../../../../autofill/keykeeper/password-change/password-change-messages";
import { BrowserApi } from "../../../../platform/browser/browser-api";
import BrowserPopupUtils from "../../../../platform/browser/browser-popup-utils";
import { PopupHeaderComponent } from "../../../../platform/popup/layout/popup-header.component";
import { PopupPageComponent } from "../../../../platform/popup/layout/popup-page.component";
import { REFUSALS } from "../../services/keykeeper-password-change.service";

/** Where each list came from, in words. */
export const WALK_LIST_WORDS: Readonly<Record<HandOffList, string>> = {
  offboarding: "keykeeperChangeListOffboarding",
  weak: "keykeeperChangeListWeak",
  reused: "keykeeperChangeListReused",
  exposed: "keykeeperChangeListExposed",
};

/** How often the page asks the background how the list is going. */
export const WALK_REFRESH_MS = 1_000;

const hostOf = (url: string | null): string => {
  try {
    return url == null ? "" : new URL(url).host;
  } catch {
    return "";
  }
};

/**
 * Keykeeper: the extension's own page for a list the web vault handed over
 * (DESIGN.md, "Assisted password change", "From the web vault, a list at a
 * time"). It offers one login at a time, "Next: <name>", with what happens
 * next and its own Change password, which is the click that starts the change
 * (rule 1): the master password first if the item asks, then the background
 * starts it for the login the list offers, and this page closes as the
 * change's tab opens. Skip goes on to the next one; Done forgets the list.
 * Below, each login on the list with how it went. While a change runs, Next
 * waits, unless the change handed over to the person: going on then leaves
 * that item asking "Did the new password work?".
 */
@Component({
  selector: "app-keykeeper-password-change-walk-page",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AsyncActionsModule,
    BadgeComponent,
    ButtonModule,
    CalloutModule,
    I18nPipe,
    PopupHeaderComponent,
    PopupPageComponent,
    TypographyModule,
  ],
  template: `
    <popup-page>
      <popup-header
        slot="header"
        [pageTitle]="'keykeeperChangePasswordsTitle' | i18n"
        showBackButton
      ></popup-header>
      @if (state(); as list) {
        <section class="tw-px-1 tw-py-2" data-testid="keykeeper-walk">
          <p bitTypography="body2" data-testid="keykeeper-walk-from">
            {{ listWords(list.list) | i18n }}
          </p>
          @if (list.running; as running) {
            <bit-callout
              type="info"
              [title]="'keykeeperPasswordChangeRunningTitle' | i18n"
              data-testid="keykeeper-walk-running"
            >
              <strong>{{ nameOf(running.cipherId) }}</strong>
              {{ running.text }}
            </bit-callout>
          }
          @if (offered(); as next) {
            <div class="tw-mb-4" data-testid="keykeeper-walk-next">
              <h2 bitTypography="h5" class="tw-mb-1">
                {{ "keykeeperChangePasswordsNext" | i18n: next.name }}
              </h2>
              @if (next.site) {
                <p bitTypography="body2" class="tw-mb-1 tw-text-muted">{{ next.site }}</p>
              }
              <p bitTypography="body2">{{ "keykeeperPasswordChangeConfirmText" | i18n }}</p>
              @if (list.running?.handedOver) {
                <p bitTypography="body2" data-testid="keykeeper-walk-go-on">
                  {{ "keykeeperChangePasswordsGoOn" | i18n: nameOf(list.running!.cipherId) }}
                </p>
              }
              <div class="tw-flex tw-flex-wrap tw-gap-2">
                <button
                  type="button"
                  bitButton
                  buttonType="primary"
                  [bitAction]="start"
                  [disabled]="waiting()"
                  data-testid="keykeeper-walk-start"
                >
                  {{ "changePassword" | i18n }}
                </button>
                <button
                  type="button"
                  bitButton
                  buttonType="secondary"
                  [bitAction]="skip"
                  [disabled]="waiting()"
                  data-testid="keykeeper-walk-skip"
                >
                  {{ "skip" | i18n }}
                </button>
              </div>
            </div>
          } @else {
            <p bitTypography="body2" data-testid="keykeeper-walk-end">
              {{ "keykeeperChangePasswordsEnd" | i18n }}
            </p>
          }
          <h2 bitTypography="h6" class="tw-mb-1">{{ "keykeeperChangePasswordsList" | i18n }}</h2>
          <ul class="tw-mb-4 tw-list-none tw-ps-0" data-testid="keykeeper-walk-rows">
            @for (row of rows(); track row.cipherId) {
              <li
                class="tw-flex tw-items-center tw-justify-between tw-gap-2 tw-py-1"
                data-testid="keykeeper-walk-row"
                [attr.data-name]="row.name"
              >
                <span class="tw-truncate">{{ row.name }}</span>
                @if (row.result; as result) {
                  <span
                    bitBadge
                    size="small"
                    [variant]="result.tone"
                    data-testid="keykeeper-walk-result"
                  >
                    {{ result.words | i18n }}
                  </span>
                }
              </li>
            }
          </ul>
          <div class="tw-flex tw-flex-wrap tw-gap-2">
            @if (offered() != null && !waiting()) {
              <button
                type="button"
                bitButton
                buttonType="secondary"
                (click)="changeAll()"
                data-testid="keykeeper-walk-change-all"
              >
                {{ "keykeeperChangeSeveralAllOnList" | i18n }}
              </button>
            }
            <button
              type="button"
              bitButton
              buttonType="secondary"
              [bitAction]="done"
              data-testid="keykeeper-walk-done"
            >
              {{ "done" | i18n }}
            </button>
          </div>
        </section>
      } @else if (loaded()) {
        <p bitTypography="body2" class="tw-px-1 tw-py-2" data-testid="keykeeper-walk-none">
          {{ "keykeeperChangePasswordsNone" | i18n }}
        </p>
      }
    </popup-page>
  `,
})
export class KeykeeperPasswordChangeWalkPageComponent implements OnInit, OnDestroy {
  private readonly accountService = inject(AccountService);
  private readonly cipherService = inject(CipherService);
  private readonly i18nService = inject(I18nService);
  private readonly logService = inject(LogService);
  private readonly passwordRepromptService = inject(PasswordRepromptService);
  private readonly router = inject(Router);
  private readonly toastService = inject(ToastService);

  /** The list, as the background last said. */
  protected readonly state = signal<WalkState | null>(null);
  protected readonly loaded = signal(false);
  /** The person's items, by id: the background sends ids only. */
  private readonly items = signal<ReadonlyMap<string, CipherView>>(new Map());
  private timer: ReturnType<typeof setInterval> | null = null;

  /** The login the list offers now, with its name and site. */
  protected readonly offered = computed(() => {
    const id = this.state()?.next;
    const item = id == null ? undefined : this.items().get(id);
    return item == null
      ? null
      : { id: item.id, name: item.name, site: hostOf(passwordChangeWebsite(item.login?.uris)) };
  });

  /** A change runs and hasn't handed over: the next one waits for it. */
  protected readonly waiting = computed(() => {
    const running = this.state()?.running;
    return running != null && !running.handedOver;
  });

  protected readonly rows = computed(() =>
    (this.state()?.rows ?? []).map((row) => ({
      cipherId: row.cipherId,
      name: this.nameOf(row.cipherId),
      result:
        row.result == null
          ? null
          : { words: WALK_RESULT_WORDS[row.result], tone: WALK_RESULT_TONES[row.result] },
    })),
  );

  async ngOnInit() {
    await this.load();
    this.timer = setInterval(() => void this.refresh(), WALK_REFRESH_MS);
  }

  ngOnDestroy() {
    if (this.timer != null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** Reads the person's items, then the list. */
  async load() {
    try {
      const userId = await firstValueFrom(this.accountService.activeAccount$.pipe(getUserId));
      const ciphers = await this.cipherService.getAllDecrypted(userId);
      this.items.set(new Map(ciphers.map((c) => [c.id, c])));
    } catch (error) {
      this.logService.error(error);
    }
    await this.refresh();
    this.loaded.set(true);
  }

  /** Asks the background how the list is going. */
  async refresh() {
    const answer = await BrowserApi.sendMessageWithResponse<{ result?: WalkState | null }>(
      PASSWORD_CHANGE_WALK,
    );
    this.state.set(answer?.result ?? null);
  }

  protected listWords(list: HandOffList): string {
    return WALK_LIST_WORDS[list];
  }

  protected nameOf(cipherId: string): string {
    return this.items().get(cipherId)?.name ?? "";
  }

  /** Change password: the master password first if the item asks, then the background starts it. */
  protected readonly start = async () => {
    const next = this.offered();
    const item = next == null ? undefined : this.items().get(next.id);
    if (item == null || this.waiting()) {
      return;
    }
    if (!(await this.passwordRepromptService.passwordRepromptCheck(item))) {
      return;
    }
    // The new tab takes focus, which can close the popup before any answer,
    // so the background does everything and the page only asks.
    const answer = await BrowserApi.sendMessageWithResponse<{ result?: StartAnswer }>(
      PASSWORD_CHANGE_START,
      { cipherId: item.id, repromptPassed: true, walk: true },
    );
    const result = answer?.result;
    if (result?.started) {
      this.close();
      return;
    }
    const reason: StartRefusal = result?.started === false ? result.reason : "notAllowed";
    this.toastService.showToast({
      variant: "error",
      message: this.i18nService.t(REFUSALS[reason] ?? REFUSALS.notAllowed),
    });
    await this.refresh();
  };

  /** Skip: the list goes on to the next login. */
  protected readonly skip = async () => {
    const next = this.offered();
    if (next == null) {
      return;
    }
    await BrowserApi.sendMessageWithResponse(PASSWORD_CHANGE_WALK_SKIP, { cipherId: next.id });
    await this.refresh();
  };

  /** Done: the list is forgotten, and the toolbar button opens the items again. */
  protected readonly done = async () => {
    await BrowserApi.sendMessageWithResponse(PASSWORD_CHANGE_WALK_END);
    if (BrowserPopupUtils.inPopout(window)) {
      window.close();
      return;
    }
    await this.router.navigate(["/tabs/vault"]);
  };

  /**
   * Change all on this list: "Change several", with this list picked. The
   * batch starts there, with the master password.
   */
  protected async changeAll() {
    await this.router.navigate(["/password-change-several"], { queryParams: { from: "walk" } });
  }

  /** The toolbar's popup closes; the list's own window does too. */
  private close() {
    if (BrowserPopupUtils.inPopout(window)) {
      window.close();
    } else if (BrowserPopupUtils.inPopup(window)) {
      BrowserApi.closePopup(window);
    }
  }
}
