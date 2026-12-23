// Keykeeper: the page an email's "This wasn't me" opens, `#/not-me?t=<token>`
// (DESIGN.md, "Sign-in history and 'This wasn't me'"): from a new sign-in's
// email, a recovery's "finished" email, or a reset's. No session is needed.
// It first asks the server what the link is about (which changes nothing),
// says so (the device, when, how, and where, with the location database's
// credit), and asks once: "Sign out <device> and change your master
// password?" Only on yes does the token go to the server to act. Then every
// device asks for a new master password at its next unlock; where that
// device had set a new master password itself, the person no longer knows
// it, so the page sends them to get back in their own way, and to change the
// encryption key once they're back in, since that device had the vault's key.

import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  OnInit,
  signal,
} from "@angular/core";
import { ActivatedRoute } from "@angular/router";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import {
  keykeeperEmailLinkToken,
  keykeeperNotMe,
  keykeeperNotMeAbout,
  KeykeeperNotMeLink,
} from "@bitwarden/common/auth/keykeeper/email-links";
import {
  keykeeperSignInHowWords,
  keykeeperSignInWhenWords,
} from "@bitwarden/common/auth/keykeeper/sign-ins";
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

type NotMeDone = {
  sentence: string;
  /** Once back in, a key change: that device had the vault's key. */
  changeKeyLater: boolean;
};

@Component({
  selector: "app-keykeeper-not-me-link",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonModule, CalloutModule, I18nPipe, IconModule, LinkModule, TypographyModule],
  template: `
    <div data-testid="keykeeper-not-me-link">
      @if (token == null) {
        <bit-callout type="warning" [title]="null" data-testid="email-link-incomplete">
          {{ "keykeeperEmailLinkIncomplete" | i18n }}
        </bit-callout>
      } @else if (done(); as d) {
        <p bitTypography="body1" data-testid="not-me-done">{{ d.sentence }}</p>
        @if (d.changeKeyLater) {
          <p bitTypography="body1" data-testid="not-me-change-key">
            {{ "keykeeperNotMeChangeKeyOnceBack" | i18n }}
          </p>
        }
      } @else if (about(); as link) {
        <p bitTypography="body1" class="tw-font-semibold" data-testid="not-me-question">
          {{ "keykeeperNotMeQuestion" | i18n: deviceName() }}
        </p>
        <dl class="tw-mb-4 tw-text-sm">
          <dt class="tw-font-medium">{{ "keykeeperApproveSignInDevice" | i18n }}</dt>
          <dd class="tw-mb-1" data-testid="not-me-device">{{ deviceName() }}</dd>
          @if (whenWords(); as when) {
            <dt class="tw-font-medium">{{ "keykeeperApproveSignInWhen" | i18n }}</dt>
            <dd class="tw-mb-1" data-testid="not-me-when">{{ when }}</dd>
          }
          @if (howWords(); as how) {
            <dt class="tw-font-medium">{{ "keykeeperNotMeHow" | i18n }}</dt>
            <dd class="tw-mb-1" data-testid="not-me-how">{{ how }}</dd>
          }
          @if (link.location != null || (link.locationSource != null && link.ipAddress != null)) {
            <dt class="tw-font-medium">{{ "keykeeperApproveSignInWhere" | i18n }}</dt>
            <dd class="tw-mb-1" data-testid="not-me-where">
              {{ link.location ?? ("keykeeperApproveSignInUnknownLocation" | i18n) }}
              @if (link.ipAddress) {
                <span class="tw-text-muted">({{ link.ipAddress }})</span>
              }
            </dd>
          } @else if (link.ipAddress != null) {
            <dt class="tw-font-medium">{{ "keykeeperApproveSignInAddress" | i18n }}</dt>
            <dd class="tw-mb-1" data-testid="not-me-address">{{ link.ipAddress }}</dd>
          }
        </dl>
        @if (credit(); as src) {
          <p class="tw-mb-4 tw-mt-0 tw-text-xs tw-text-muted" data-testid="not-me-location-credit">
            @if (src.url) {
              <a bitLink [href]="src.url" target="_blank" rel="noreferrer">{{ src.name }}</a>
            } @else {
              {{ src.name }}
            }
          </p>
        }
        @if (refusal(); as text) {
          <bit-callout type="danger" [title]="null" class="tw-mb-4" data-testid="not-me-refused">
            {{ text }}
          </bit-callout>
        }
        @if (!linkEnded()) {
          <button
            type="button"
            bitButton
            block
            buttonType="primary"
            data-testid="not-me-confirm"
            [loading]="busy()"
            (click)="signOut()"
          >
            {{ "keykeeperEmailLinkSignItOut" | i18n }}
          </button>
        }
      } @else if (refusal(); as text) {
        <bit-callout type="danger" [title]="null" data-testid="not-me-refused">
          {{ text }}
        </bit-callout>
      } @else {
        <div class="tw-flex tw-justify-center tw-py-4" data-testid="not-me-loading">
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
export class KeykeeperNotMeLinkComponent implements OnInit {
  private readonly apiService = inject(ApiService);
  private readonly i18nService = inject(I18nService);

  /** The link's token, or null when the link was cut short: nothing can be sent. */
  protected readonly token = keykeeperEmailLinkToken(
    inject(ActivatedRoute).snapshot.queryParamMap.get("t"),
  );

  protected readonly about = signal<KeykeeperNotMeLink | null>(null);
  protected readonly busy = signal(false);
  protected readonly refusal = signal<string | null>(null);
  protected readonly linkEnded = signal(false);
  protected readonly done = signal<NotMeDone | null>(null);

  private readonly translate = (key: string, ...args: string[]): string =>
    this.i18nService.t(key, ...args);

  protected readonly deviceName = computed(
    () => this.about()?.device ?? this.i18nService.t("keykeeperRecoveryUnknownDevice"),
  );

  protected readonly whenWords = computed(() =>
    keykeeperSignInWhenWords(this.about()?.at, this.translate, this.i18nService.translationLocale),
  );

  /** The location database's credit, when the page shows a place from it. */
  protected readonly credit = computed(() => {
    const link = this.about();
    return link?.location != null ? link.locationSource : null;
  });

  /** How it signed in; no how is a reset from a device that still unlocks. */
  protected readonly howWords = computed(() => {
    const link = this.about();
    if (link == null) {
      return null;
    }
    return link.how == null
      ? this.i18nService.t("keykeeperNotMeHowReset")
      : keykeeperSignInHowWords(link.how, this.translate);
  });

  async ngOnInit(): Promise<void> {
    if (this.token == null) {
      return;
    }
    try {
      this.about.set(await keykeeperNotMeAbout(this.apiService, this.token));
    } catch (e) {
      this.refusal.set(keykeeperEmailLinkRefusal(e).text);
    }
  }

  /** The person said yes: the token goes to the server to act, in the body. */
  protected async signOut(): Promise<void> {
    const link = this.about();
    if (this.token == null || link == null || this.busy() || this.linkEnded()) {
      return;
    }
    this.busy.set(true);
    this.refusal.set(null);
    try {
      const answer = await keykeeperNotMe(this.apiService, this.token);
      const device = answer.signedOut ?? this.deviceName();
      const newPasswordSet = answer.newPasswordSet || link.newPasswordSet;
      if (newPasswordSet) {
        this.done.set({
          sentence: this.i18nService.t("keykeeperNotMeSignedOutNewPassword", device),
          changeKeyLater: true,
        });
      } else if (answer.mustChangePassword) {
        this.done.set({
          sentence: this.i18nService.t("keykeeperNotMeSignedOut", device),
          changeKeyLater: false,
        });
      } else {
        // An account without a master password has none to change.
        this.done.set({
          sentence: this.i18nService.t("keykeeperDeviceSignedOut", device),
          changeKeyLater: false,
        });
      }
    } catch (e) {
      const refusal = keykeeperEmailLinkRefusal(e);
      this.refusal.set(refusal.text);
      this.linkEnded.set(refusal.final);
    } finally {
      this.busy.set(false);
    }
  }
}
