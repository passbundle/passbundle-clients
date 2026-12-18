import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  OnDestroy,
  OnInit,
  signal,
} from "@angular/core";
import { ActivatedRoute } from "@angular/router";
import { firstValueFrom } from "rxjs";

import { CollectionService } from "@bitwarden/admin-console/common";
import { AuditService } from "@bitwarden/common/abstractions/audit.service";
import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { getUserId } from "@bitwarden/common/auth/services/account.service";
import { checkPasswords } from "@bitwarden/common/dirt/keykeeper/pwned-passwords";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { PasswordStrengthServiceAbstraction } from "@bitwarden/common/tools/password-strength";
import { UserId } from "@bitwarden/common/types/guid";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
import { FolderService } from "@bitwarden/common/vault/abstractions/folder/folder.service.abstraction";
import { ownerPlaces, OwnerPlace } from "@bitwarden/common/vault/keykeeper/folders-by-owner";
import { allowedIn } from "@bitwarden/common/vault/keykeeper/password-change";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import {
  AsyncActionsModule,
  ButtonModule,
  CalloutModule,
  ToastService,
  TypographyModule,
} from "@bitwarden/components";
import { I18nPipe } from "@bitwarden/ui-common";
import { PasswordRepromptService } from "@bitwarden/vault";

import {
  BATCH_MAX,
  BatchAnswer,
  BatchRefusal,
  BatchState,
  PASSWORD_CHANGE_BATCH,
  PASSWORD_CHANGE_BATCH_START,
  PASSWORD_CHANGE_BATCH_STOP,
  PASSWORD_CHANGE_WALK,
  WalkState,
} from "../../../../autofill/keykeeper/password-change/password-change-messages";
import { BrowserApi } from "../../../../platform/browser/browser-api";
import BrowserPopupUtils from "../../../../platform/browser/browser-popup-utils";
import { PopupHeaderComponent } from "../../../../platform/popup/layout/popup-header.component";
import { PopupPageComponent } from "../../../../platform/popup/layout/popup-page.component";

import {
  changeable,
  ConfirmCounts,
  confirmCounts,
  exposedOnes,
  firstTicked,
  groupWaiting,
  inPlace,
  REPORT_ORDER,
  REPORT_WORDS,
  reusedOnes,
  SeveralSource,
  siteOf,
  totals,
  weakOnes,
} from "./password-change-several";

/** Why a batch didn't start, in words. */
export const BATCH_REFUSALS: Record<BatchRefusal, string> = {
  notAllowed: "keykeeperChangeSeveralNotStartedNotAllowed",
  verify: "keykeeperChangeSeveralNotStartedVerify",
  noMasterPassword: "keykeeperChangeSeveralNoMasterPassword",
  tooMany: "keykeeperChangeSeveralNotStartedTooMany",
  running: "keykeeperPasswordChangeNotStartedRunning",
  locked: "keykeeperPasswordChangeNotStartedLocked",
  window: "keykeeperChangeSeveralNotStartedWindow",
};

/** Each source's name (messages' keys). */
const SOURCE_WORDS: Record<SeveralSource, string> = {
  weak: "keykeeperChangeSeveralWeak",
  reused: "keykeeperChangeSeveralReused",
  exposed: "keykeeperChangeSeveralExposed",
  folder: "keykeeperChangeSeveralFolder",
  pick: "keykeeperChangeSeveralPick",
  handed: "keykeeperChangeSeveralHanded",
};

/** How often the page asks how the batch is going. */
export const BATCH_REFRESH_MS = 1_000;

/**
 * Keykeeper: "Change several" (DESIGN.md, "Assisted password change",
 * "Change several"). Before a batch: pick where the logins come from (weak,
 * reused, or exposed passwords, a folder, logins picked one by one, or the
 * list the web vault handed over; never everything), untick any, then the
 * confirm screen (how many, on which sites, how many likely go through on
 * their own and how many probably need you, and that each new password is
 * saved before its site is touched), and Start, which asks for the master
 * password right then, whatever the items' own settings. The batch runs in a
 * window of its own, whose first tab is this page: how each login went,
 * what's waiting for the person grouped by what they have to do, Stop, and
 * at the end, the report.
 */
@Component({
  selector: "app-keykeeper-password-change-several-page",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AsyncActionsModule,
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
        [pageTitle]="'keykeeperChangeSeveralTitle' | i18n"
        showBackButton
      ></popup-header>
      <section class="tw-px-1 tw-py-2" data-testid="keykeeper-several">
        @if (batch(); as b) {
          <!-- The batch: how it's going, then the report -->
          <p bitTypography="body1" data-testid="keykeeper-several-status">
            {{
              (b.stopped
                ? "keykeeperChangeSeveralStopped"
                : b.done
                  ? "keykeeperChangeSeveralDone"
                  : "keykeeperChangeSeveralRunning"
              ) | i18n
            }}
          </p>
          <ul class="tw-mb-3 tw-list-none tw-ps-0" data-testid="keykeeper-several-totals">
            @for (result of reportOrder; track result) {
              @if (batchTotals()[result] > 0) {
                <li [attr.data-result]="result">
                  {{ reportWords[result] | i18n }}: {{ batchTotals()[result] }}
                </li>
              }
            }
          </ul>
          @for (group of waiting(); track group.need) {
            <div class="tw-mb-3" data-testid="keykeeper-several-waiting" [attr.data-need]="group.need">
              <h2 bitTypography="h6" class="tw-mb-1">{{ group.need | i18n }}</h2>
              <ul class="tw-list-none tw-ps-0">
                @for (id of group.ids; track id) {
                  <li>{{ nameOf(id) }}</li>
                }
              </ul>
            </div>
          }
          <ul class="tw-mb-3 tw-list-none tw-ps-0" data-testid="keykeeper-several-rows">
            @for (row of b.rows; track row.cipherId) {
              <li
                class="tw-py-1"
                data-testid="keykeeper-several-row"
                [attr.data-name]="nameOf(row.cipherId)"
                [attr.data-result]="row.result"
              >
                <span>{{ nameOf(row.cipherId) }}</span>
                @if (row.result; as result) {
                  <span class="tw-ms-2 tw-text-muted">{{ reportWords[result] | i18n }}</span>
                }
                @if (row.reason && row.result !== "waiting") {
                  <span class="tw-block tw-text-sm tw-text-muted">{{ row.reason | i18n: siteOfId(row.cipherId) }}</span>
                }
              </li>
            }
          </ul>
          @if (!b.done) {
            <button
              type="button"
              bitButton
              buttonType="secondary"
              [bitAction]="stop"
              data-testid="keykeeper-several-stop"
            >
              {{ "keykeeperChangeSeveralStop" | i18n }}
            </button>
          }
        } @else if (confirming()) {
          <!-- The confirm screen -->
          <h2 bitTypography="h5" data-testid="keykeeper-several-confirm-title">
            {{
              counts().total === 1
                ? ("keykeeperChangeSeveralConfirmTitleOne" | i18n)
                : ("keykeeperChangeSeveralConfirmTitle" | i18n: counts().total.toString())
            }}
          </h2>
          <p bitTypography="body2">{{ "keykeeperChangeSeveralConfirmText" | i18n }}</p>
          <p bitTypography="body2" data-testid="keykeeper-several-outlook">
            {{
              "keykeeperChangeSeveralOutlook"
                | i18n
                  : counts().onTheirOwn.toString()
                  : counts().needYou.toString()
                  : counts().unknown.toString()
            }}
          </p>
          <ul class="tw-mb-3 tw-ps-4 tw-text-sm" data-testid="keykeeper-several-sites">
            @for (site of counts().sites; track site) {
              <li>{{ site }}</li>
            }
          </ul>
          <div class="tw-flex tw-flex-wrap tw-gap-2">
            <button
              type="button"
              bitButton
              buttonType="primary"
              [bitAction]="start"
              data-testid="keykeeper-several-start"
            >
              {{ "keykeeperChangeSeveralStart" | i18n }}
            </button>
            <button type="button" bitButton buttonType="secondary" (click)="confirming.set(false)">
              {{ "back" | i18n }}
            </button>
          </div>
        } @else {
          <!-- Picking -->
          <p bitTypography="body2">{{ "keykeeperChangeSeveralIntro" | i18n }}</p>
          <div class="tw-mb-3 tw-flex tw-flex-wrap tw-gap-2" role="group" data-testid="keykeeper-several-sources">
            @for (s of sources(); track s) {
              <button
                type="button"
                bitButton
                size="small"
                [buttonType]="source() === s ? 'primary' : 'secondary'"
                [attr.aria-pressed]="source() === s"
                [attr.data-source]="s"
                (click)="pickSource(s)"
              >
                {{ sourceWords[s] | i18n }}
              </button>
            }
          </div>
          @if (source() === "folder") {
            <label class="tw-mb-3 tw-block">
              <span class="tw-block tw-text-sm">{{ "keykeeperChangeSeveralFolder" | i18n }}</span>
              <select
                class="tw-w-full"
                data-testid="keykeeper-several-place"
                (change)="pickPlace($any($event.target).value)"
              >
                <option value=""></option>
                @for (place of places(); track place.key) {
                  <option [value]="place.key">{{ indent(place) }}{{ place.label }}</option>
                }
              </select>
            </label>
          }
          @if (checking()) {
            <p bitTypography="body2">{{ "keykeeperChangeSeveralChecking" | i18n }}</p>
          }
          @if (source() != null && !checking()) {
            @if (offered().length === 0) {
              <p bitTypography="body2" data-testid="keykeeper-several-none">
                {{ "keykeeperChangeSeveralNone" | i18n }}
              </p>
            } @else {
              @if (offered().length > max) {
                <p bitTypography="body2">{{ "keykeeperChangeSeveralAtMost" | i18n: max.toString() }}</p>
              }
              <ul class="tw-mb-3 tw-list-none tw-ps-0" data-testid="keykeeper-several-offered">
                @for (cipher of offered(); track cipher.id) {
                  <li>
                    <label class="tw-flex tw-items-center tw-gap-2">
                      <input
                        type="checkbox"
                        [checked]="ticked().has(cipher.id)"
                        [disabled]="!ticked().has(cipher.id) && ticked().size >= max"
                        (change)="toggle(cipher.id)"
                        [attr.data-name]="cipher.name"
                      />
                      <span>{{ cipher.name }}</span>
                      <span class="tw-text-sm tw-text-muted">{{ site(cipher) }}</span>
                    </label>
                  </li>
                }
              </ul>
              <button
                type="button"
                bitButton
                buttonType="primary"
                [disabled]="ticked().size === 0"
                (click)="confirming.set(true)"
                data-testid="keykeeper-several-next"
              >
                {{
                  ticked().size === 1
                    ? ("keykeeperChangeSeveralChangeOne" | i18n)
                    : ("keykeeperChangeSeveralChangeN" | i18n: ticked().size.toString())
                }}
              </button>
            }
          }
        }
      </section>
    </popup-page>
  `,
})
export class KeykeeperPasswordChangeSeveralPageComponent implements OnInit, OnDestroy {
  private readonly accountService = inject(AccountService);
  private readonly auditService = inject(AuditService);
  private readonly cipherService = inject(CipherService);
  private readonly collectionService = inject(CollectionService);
  private readonly folderService = inject(FolderService);
  private readonly i18nService = inject(I18nService);
  private readonly logService = inject(LogService);
  private readonly organizationService = inject(OrganizationService);
  private readonly passwordRepromptService = inject(PasswordRepromptService);
  private readonly passwordStrengthService = inject(PasswordStrengthServiceAbstraction);
  private readonly route = inject(ActivatedRoute);
  private readonly toastService = inject(ToastService);

  protected readonly max = BATCH_MAX;
  protected readonly reportOrder = REPORT_ORDER;
  protected readonly reportWords = REPORT_WORDS;
  protected readonly sourceWords = SOURCE_WORDS;

  /** The batch, while there is one. */
  protected readonly batch = signal<BatchState | null>(null);
  /** The list the web vault handed over, if there is one: a source of its own. */
  private readonly handed = signal<WalkState | null>(null);
  /** The logins the person may change on their sites. */
  private readonly allowed = signal<CipherView[]>([]);
  /** Every login of the person's, by id: the batch's rows name them. */
  private readonly byId = signal<ReadonlyMap<string, CipherView>>(new Map());
  protected readonly places = signal<OwnerPlace[]>([]);
  protected readonly source = signal<SeveralSource | null>(null);
  protected readonly offered = signal<CipherView[]>([]);
  protected readonly ticked = signal<ReadonlySet<string>>(new Set());
  protected readonly checking = signal(false);
  protected readonly confirming = signal(false);
  private timer: ReturnType<typeof setInterval> | null = null;

  protected readonly sources = computed<SeveralSource[]>(() => [
    ...(this.handed() != null ? (["handed"] as SeveralSource[]) : []),
    "weak",
    "reused",
    "exposed",
    "folder",
    "pick",
  ]);

  /** The logins ticked, in the order offered. */
  protected readonly picked = computed(() =>
    this.offered().filter((c) => this.ticked().has(c.id)),
  );

  protected readonly counts = computed<ConfirmCounts>(() => confirmCounts(this.picked()));
  protected readonly batchTotals = computed(() => totals(this.batch()?.rows ?? []));
  protected readonly waiting = computed(() => groupWaiting(this.batch()?.rows ?? []));

  async ngOnInit() {
    await this.load();
    if (this.route.snapshot.queryParamMap.get("from") === "walk" && this.handed() != null) {
      await this.pickSource("handed");
    }
    this.timer = setInterval(() => void this.refresh(), BATCH_REFRESH_MS);
  }

  ngOnDestroy() {
    if (this.timer != null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** Reads the person's logins and places, the list the web vault handed over, and the batch. */
  async load() {
    try {
      const userId = await firstValueFrom(this.accountService.activeAccount$.pipe(getUserId));
      const [ciphers, organizations] = await Promise.all([
        this.cipherService.getAllDecrypted(userId),
        firstValueFrom(this.organizationService.organizations$(userId)),
      ]);
      this.byId.set(new Map(ciphers.map((c) => [c.id, c])));
      this.allowed.set(changeable(ciphers, allowedIn(organizations)));
      this.places.set(await this.placesOf(userId, organizations));
    } catch (error) {
      this.logService.error(error);
    }
    const walk = await BrowserApi.sendMessageWithResponse<{ result?: WalkState | null }>(
      PASSWORD_CHANGE_WALK,
    );
    this.handed.set(walk?.result ?? null);
    await this.refresh();
  }

  /** Asks the background how the batch is going. */
  async refresh() {
    const answer = await BrowserApi.sendMessageWithResponse<{ result?: BatchState | null }>(
      PASSWORD_CHANGE_BATCH,
    );
    this.batch.set(answer?.result ?? null);
  }

  private async placesOf(
    userId: UserId,
    organizations: { id: string; name: string }[],
  ): Promise<OwnerPlace[]> {
    const [folders, collections] = await Promise.all([
      firstValueFrom(this.folderService.folderViews$(userId)),
      firstValueFrom(this.collectionService.decryptedCollections$(userId)),
    ]);
    return ownerPlaces({
      personalLabel: this.i18nService.t("myVault"),
      noFolderLabel: this.i18nService.t("itemsWithNoFolder"),
      folders: folders.filter((f) => !!f.id).map((f) => ({ id: f.id!, name: f.name })),
      organizations: organizations.map((o) => ({ id: o.id, name: o.name })),
      collections: collections.map((c) => ({
        id: c.id as string,
        name: c.name,
        organizationId: c.organizationId as string,
      })),
    });
  }

  /** Picks where the logins come from: what it offers is ticked, up to 50. */
  protected async pickSource(source: SeveralSource) {
    this.source.set(source);
    const allowed = this.allowed();
    let offered: CipherView[] = [];
    switch (source) {
      case "weak":
        offered = weakOnes(
          allowed,
          (password, hints) =>
            this.passwordStrengthService.getPasswordStrength(password, null, hints)?.score ?? null,
        );
        break;
      case "reused":
        offered = reusedOnes(allowed);
        break;
      case "exposed":
        offered = await this.exposed(allowed);
        break;
      case "handed": {
        const ids = new Set((this.handed()?.rows ?? []).map((r) => r.cipherId));
        offered = allowed.filter((c) => ids.has(c.id));
        break;
      }
      case "pick":
        // Logins one by one: every one offered, nothing ticked.
        offered = allowed;
        break;
      case "folder":
        // A folder's logins once one is picked.
        offered = [];
        break;
    }
    this.offered.set(offered);
    this.ticked.set(source === "pick" ? new Set() : firstTicked(offered));
  }

  /** The exposed passwords: the breach check runs now, as the web vault's report does, sending only 5-character prefixes. */
  private async exposed(allowed: CipherView[]): Promise<CipherView[]> {
    this.checking.set(true);
    try {
      const results = await checkPasswords(
        allowed.map((c) => c.login.password),
        (password) => this.auditService.passwordLeakedStrict(password),
      );
      return exposedOnes(allowed, results);
    } catch (error) {
      this.logService.error(error);
      this.toastService.showToast({
        variant: "error",
        message: this.i18nService.t("keykeeperChangeSeveralCheckFailed"),
      });
      return [];
    } finally {
      this.checking.set(false);
    }
  }

  protected pickPlace(key: string) {
    const place = this.places().find((p) => p.key === key);
    const offered =
      place == null
        ? []
        : inPlace(this.allowed(), {
            kind: place.kind,
            folderId: place.folderId,
            collectionId: place.collectionId,
            organizationId: place.organizationId,
          });
    this.offered.set(offered);
    this.ticked.set(firstTicked(offered));
  }

  protected toggle(cipherId: string) {
    const ticked = new Set(this.ticked());
    if (ticked.has(cipherId)) {
      ticked.delete(cipherId);
    } else if (ticked.size < BATCH_MAX) {
      ticked.add(cipherId);
    }
    this.ticked.set(ticked);
  }

  protected indent(place: OwnerPlace): string {
    return "  ".repeat(place.depth);
  }

  protected site(cipher: CipherView): string {
    return siteOf(cipher);
  }

  protected nameOf(cipherId: string): string {
    return this.byId().get(cipherId)?.name ?? "";
  }

  protected siteOfId(cipherId: string): string {
    const cipher = this.byId().get(cipherId);
    return cipher == null ? "" : siteOf(cipher);
  }

  /**
   * Start: the master password, asked right then whatever the items' own
   * settings, then the background starts the batch in a window of its own.
   */
  protected readonly start = async () => {
    const ids = this.picked().map((c) => c.id);
    if (ids.length === 0) {
      return;
    }
    if (!(await this.passwordRepromptService.enabled())) {
      this.toastService.showToast({
        variant: "error",
        message: this.i18nService.t(BATCH_REFUSALS.noMasterPassword),
      });
      return;
    }
    if (!(await this.passwordRepromptService.showPasswordPrompt())) {
      return;
    }
    const answer = await BrowserApi.sendMessageWithResponse<{ result?: BatchAnswer }>(
      PASSWORD_CHANGE_BATCH_START,
      { ids, verified: true },
    );
    const result = answer?.result;
    if (result?.started) {
      this.confirming.set(false);
      if (BrowserPopupUtils.inPopup(window)) {
        BrowserApi.closePopup(window);
        return;
      }
      await this.refresh();
      return;
    }
    const reason: BatchRefusal = result?.started === false ? result.reason : "notAllowed";
    this.toastService.showToast({
      variant: "error",
      message: this.i18nService.t(BATCH_REFUSALS[reason] ?? BATCH_REFUSALS.notAllowed),
    });
  };

  /** Stop: the batch stops at once, as closing its window does. */
  protected readonly stop = async () => {
    await BrowserApi.sendMessageWithResponse(PASSWORD_CHANGE_BATCH_STOP);
    await this.refresh();
  };
}
