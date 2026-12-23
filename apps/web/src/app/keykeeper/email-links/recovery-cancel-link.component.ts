// Keykeeper: the page an email's "This wasn't me: cancel it" and "Keep my
// account" open, `#/recovery-cancel?t=<token>` (DESIGN.md, "Notices and
// Cancel", "Cancel", and "After a Cancel, the fix for what it shows"). No
// session is needed. It first asks the server what the link would cancel
// (which changes nothing), then asks the right question: for a delete, "Keep
// your account?", with Keep my account; for the rest, "Cancel this request to
// get into your account?" with what it is, the device, and when it ends, and
// Cancel it. A request an organization's policy started (or took over) can't
// be canceled from here, so for one the page says that, what it is, and that
// leaving the organization before its end is what's left, with nothing to
// press. Only on yes does the token go to the server to act, in the
// request's body. Once canceled, the fix the devices' prompt gives for its
// kind, with a link to sign in and do it (a delete needs none), and a key
// change when that device had already received the vault's key.

import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  OnInit,
  signal,
} from "@angular/core";
import { ActivatedRoute, RouterLink } from "@angular/router";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import {
  keykeeperCancelByEmail,
  KeykeeperCancelLink,
  keykeeperCancelLinkAbout,
  keykeeperEmailLinkToken,
} from "@bitwarden/common/auth/keykeeper/email-links";
import {
  keykeeperParseServerDate,
  keykeeperRecoveryWhen,
} from "@bitwarden/common/auth/keykeeper/recovery-request";
import {
  KeykeeperAfterCancelAction,
  keykeeperAfterCancelWords,
  keykeeperWaitingRecoveryWords,
} from "@bitwarden/common/auth/keykeeper/recovery-waiting";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import {
  ButtonModule,
  CalloutModule,
  IconModule,
  LinkModule,
  TypographyModule,
} from "@bitwarden/components";
import { I18nPipe } from "@bitwarden/ui-common";

import { keykeeperEmailLinkRefusal } from "./email-link-refusal";

/** Where the web vault does each fix, once signed in (the same pages the devices' prompt opens). */
const FIX_ROUTES: Record<KeykeeperAfterCancelAction, string> = {
  "make-code": "/settings/security/getting-back-in",
  "change-password": "/settings/security/password",
  "sign-out-device": "/settings/security/sign-in-history",
};
const CHANGE_KEY_ROUTE = "/settings/security/security-keys";

type Canceled = {
  deleteKept: boolean;
  fix: string | null;
  afterRelease: string | null;
  fixRoute: string | null;
};

@Component({
  selector: "app-keykeeper-recovery-cancel-link",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ButtonModule,
    CalloutModule,
    I18nPipe,
    IconModule,
    LinkModule,
    RouterLink,
    TypographyModule,
  ],
  template: `
    <div data-testid="keykeeper-recovery-cancel-link">
      @if (token == null) {
        <bit-callout type="warning" [title]="null" data-testid="email-link-incomplete">
          {{ "keykeeperEmailLinkIncomplete" | i18n }}
        </bit-callout>
      } @else if (canceled(); as done) {
        <p bitTypography="body1" class="tw-font-semibold" data-testid="recovery-cancel-done">
          {{ "keykeeperEmailLinkCanceled" | i18n }}
        </p>
        @if (done.deleteKept) {
          <p bitTypography="body1" data-testid="recovery-cancel-delete-kept">
            {{ "keykeeperEmailLinkCanceledDelete" | i18n }}
          </p>
        }
        @if (done.fix) {
          <p bitTypography="body1" data-testid="recovery-cancel-fix">{{ done.fix }}</p>
        }
        @if (done.afterRelease) {
          <p bitTypography="body1" data-testid="recovery-cancel-after-release">
            {{ done.afterRelease }}
          </p>
        }
        @if (done.fixRoute) {
          <a bitLink [routerLink]="done.fixRoute" data-testid="recovery-cancel-sign-in">{{
            "keykeeperEmailLinkSignInToFix" | i18n
          }}</a>
        }
      } @else if (about(); as link) {
        @if (!link.mayCancel) {
          <p bitTypography="body1" class="tw-font-semibold" data-testid="recovery-cancel-question">
            {{ "keykeeperGettingBackInPolicyCannotCancel" | i18n }}
          </p>
          @if (words(); as w) {
            <p bitTypography="body1" data-testid="recovery-cancel-what">{{ w.lead }}</p>
          }
          <p bitTypography="body1" data-testid="recovery-cancel-policy">
            {{ "keykeeperEmailLinkPolicyLeave" | i18n }}
          </p>
        } @else if (link.kind === "delete") {
          <p bitTypography="body1" class="tw-font-semibold" data-testid="recovery-cancel-question">
            {{ "keykeeperEmailLinkKeepQuestion" | i18n }}
          </p>
          <p bitTypography="body1" data-testid="recovery-cancel-what">
            {{ "keykeeperEmailLinkKeepWhat" | i18n }}
          </p>
        } @else {
          <p bitTypography="body1" class="tw-font-semibold" data-testid="recovery-cancel-question">
            {{ "keykeeperEmailLinkCancelQuestion" | i18n }}
          </p>
          @if (words(); as w) {
            <p bitTypography="body1" data-testid="recovery-cancel-what">{{ w.lead }}</p>
            <dl class="tw-mb-4 tw-text-sm">
              @if (w.device) {
                <dt class="tw-font-medium">{{ "keykeeperApproveSignInDevice" | i18n }}</dt>
                <dd class="tw-mb-1" data-testid="recovery-cancel-device">{{ w.device }}</dd>
              }
              @if (endsWords(); as ends) {
                <dt class="tw-font-medium">{{ "keykeeperEmailLinkCancelEnds" | i18n }}</dt>
                <dd class="tw-mb-1" data-testid="recovery-cancel-ends">{{ ends }}</dd>
              }
            </dl>
          }
        }
        @if (refusal(); as text) {
          <bit-callout
            type="danger"
            [title]="null"
            class="tw-mb-4"
            data-testid="recovery-cancel-refused"
          >
            {{ text }}
          </bit-callout>
        }
        @if (!linkEnded() && link.mayCancel) {
          <button
            type="button"
            bitButton
            block
            buttonType="primary"
            data-testid="recovery-cancel-confirm"
            [loading]="busy()"
            (click)="cancel()"
          >
            {{
              (link.kind === "delete"
                ? "keykeeperRecoveryKeepMyAccount"
                : "keykeeperRecoveryCancelIt"
              ) | i18n
            }}
          </button>
        }
      } @else if (refusal(); as text) {
        <bit-callout
          type="danger"
          [title]="null"
          class="tw-mb-4"
          data-testid="recovery-cancel-refused"
        >
          {{ text }}
        </bit-callout>
        @if (!linkEnded()) {
          <button
            type="button"
            bitButton
            block
            buttonType="secondary"
            data-testid="recovery-cancel-ask-again"
            [loading]="busy()"
            (click)="askAbout()"
          >
            {{ "keykeeperRecoveryCodeTryAgain" | i18n }}
          </button>
        }
      } @else {
        <div class="tw-flex tw-justify-center tw-py-4" data-testid="recovery-cancel-loading">
          <bit-icon
            name="bwi-spinner"
            class="bwi-spin bwi-2x"
            [ariaLabel]="'loading' | i18n"
          ></bit-icon>
        </div>
      }
    </div>
  `,
})
export class KeykeeperRecoveryCancelLinkComponent implements OnInit {
  private readonly apiService = inject(ApiService);
  private readonly i18nService = inject(I18nService);

  /** The link's token, or null when the link was cut short: nothing can be sent. */
  protected readonly token = keykeeperEmailLinkToken(
    inject(ActivatedRoute).snapshot.queryParamMap.get("t"),
  );

  /** What the link would cancel, as the server says. */
  protected readonly about = signal<KeykeeperCancelLink | null>(null);
  protected readonly busy = signal(false);
  protected readonly refusal = signal<string | null>(null);
  protected readonly linkEnded = signal(false);
  protected readonly canceled = signal<Canceled | null>(null);

  private readonly translate = (key: string, ...args: string[]): string =>
    this.i18nService.t(key, ...args);

  /** What it is and the device, in the devices' prompt's words. */
  protected readonly words = computed(() => {
    const link = this.about();
    if (link == null) {
      return null;
    }
    return keykeeperWaitingRecoveryWords(
      {
        id: "",
        kind: link.kind,
        stage: "waiting",
        device: link.device,
        deviceType: null,
        deviceIdentifier: null,
        thisDevice: false,
        ipAddress: null,
        location: null,
        startedAt: link.startedAt,
        endsAt: link.endsAt,
        approved: false,
        endsTwoStep: false,
        organization: null,
        mayCancel: link.mayCancel,
      },
      this.translate,
      this.i18nService.translationLocale,
    );
  });

  /** When it ends, while that's still ahead (a released request's has passed). */
  protected readonly endsWords = computed(() => {
    const link = this.about();
    const endsAt = keykeeperParseServerDate(link?.endsAt);
    if (link == null || endsAt == null || endsAt <= Date.now()) {
      return null;
    }
    const when = keykeeperRecoveryWhen(link.endsAt, this.i18nService.translationLocale);
    return when == null
      ? null
      : this.translate("keykeeperRecoveryAtDateTime", when.time, when.date);
  });

  async ngOnInit(): Promise<void> {
    await this.askAbout();
  }

  /** Asks the server what the link would cancel; this changes nothing. */
  protected async askAbout(): Promise<void> {
    if (this.token == null || this.busy()) {
      return;
    }
    this.busy.set(true);
    this.refusal.set(null);
    try {
      this.about.set(await keykeeperCancelLinkAbout(this.apiService, this.token));
    } catch (e) {
      const refusal = keykeeperEmailLinkRefusal(e);
      this.refusal.set(refusal.text);
      this.linkEnded.set(refusal.final);
    } finally {
      this.busy.set(false);
    }
  }

  /** The person said yes: the token goes to the server now, in the body. */
  protected async cancel(): Promise<void> {
    if (this.token == null || this.about()?.mayCancel !== true || this.busy() || this.linkEnded()) {
      return;
    }
    this.busy.set(true);
    this.refusal.set(null);
    try {
      const answer = await keykeeperCancelByEmail(this.apiService, this.token);
      const words = keykeeperAfterCancelWords(answer, (key, ...args) =>
        this.i18nService.t(key, ...args),
      );
      const fixRoute =
        words?.fixAction != null
          ? FIX_ROUTES[words.fixAction]
          : words?.afterReleaseSentence != null
            ? CHANGE_KEY_ROUTE
            : null;
      this.canceled.set({
        deleteKept: answer.kind === "delete",
        fix: words?.fixSentence ?? null,
        afterRelease: words?.afterReleaseSentence ?? null,
        fixRoute,
      });
    } catch (e) {
      const refusal = keykeeperEmailLinkRefusal(e);
      this.refusal.set(refusal.text);
      this.linkEnded.set(refusal.final);
    } finally {
      this.busy.set(false);
    }
  }
}
