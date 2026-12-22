import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { FormControl, ReactiveFormsModule } from "@angular/forms";
import { ActivatedRoute } from "@angular/router";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import {
  checkSignupCode,
  codeCheckSentenceKey,
  KeykeeperCodeCheck,
} from "@bitwarden/common/auth/keykeeper/signup-code";
import { ClientType } from "@bitwarden/common/enums";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { plainErrorMessage } from "@bitwarden/common/platform/keykeeper/plain-errors";
import { FormFieldModule, LinkModule } from "@bitwarden/components";
import { I18nPipe } from "@bitwarden/ui-common";

/** What the server said about a code. */
type CodeOutcome =
  | { kind: "accepted"; check: KeykeeperCodeCheck }
  | { kind: "refused"; message: string }
  // It couldn't be checked (too many tries, offline, an older server): it's
  // still sent, and the server redeems it or says why it couldn't.
  | { kind: "unchecked"; message: string | null };

/** The code for sign-up's last step: null for none. `stop`: hold the form once, to show why. */
export type KeykeeperSignupCodeToCarry = { code: string | null; stop: boolean };

/**
 * Keykeeper: the invite or referral code at sign-up (DESIGN.md, "Perks,
 * referral codes and the price lock", "Words on each screen"). Folded under a
 * small link until asked for, or opened and filled in by a link with
 * `?code=`. The code is checked when the person leaves the field or presses
 * Continue, and what it gives, or why it's refused, shows under it. A refused
 * code is never sent, so the account can always be made without one. Only the
 * web vault signs people up with a code.
 */
@Component({
  selector: "auth-keykeeper-signup-code",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, FormFieldModule, LinkModule, I18nPipe],
  template: `
    @if (shown) {
      @if (open()) {
        <bit-form-field>
          <bit-label>{{ "keykeeperSignupCodeLabel" | i18n }}</bit-label>
          <input
            bitInput
            type="text"
            autocomplete="off"
            [spellcheck]="false"
            [formControl]="control"
            (blur)="check()"
            data-testid="keykeeper-signup-code"
          />
        </bit-form-field>
        @if (said(); as s) {
          <p
            class="tw-mb-4 tw-text-sm"
            [class.tw-text-main]="s.kind === 'accepted'"
            [class.tw-text-danger]="s.kind === 'refused'"
            [class.tw-text-muted]="s.kind === 'unchecked'"
            [attr.role]="s.kind === 'refused' ? 'alert' : 'status'"
            [attr.data-kind]="s.kind"
            data-testid="keykeeper-signup-code-said"
          >
            {{ s.text }}
          </p>
        }
      } @else {
        <p class="tw-mb-4 tw-text-sm">
          <button
            type="button"
            bitLink
            linkType="primary"
            (click)="unfold()"
            data-testid="keykeeper-signup-code-link"
          >
            {{ "keykeeperSignupCodeAsk" | i18n }}
          </button>
        </p>
      }
    }
  `,
})
export class KeykeeperSignupCodeComponent {
  private readonly apiService = inject(ApiService);
  private readonly i18n = inject(I18nService);

  /** The web vault's sign-up only: the extension's and the desktop app's have no code. */
  protected readonly shown = inject(PlatformUtilsService).getClientType() === ClientType.Web;

  protected readonly open = signal(false);
  readonly control = new FormControl("", { nonNullable: true });

  /** The sentence under the field, for the text it was checked for. */
  private readonly outcome = signal<{ text: string; outcome: CodeOutcome } | null>(null);
  protected readonly said = signal<{ kind: CodeOutcome["kind"]; text: string } | null>(null);

  /** The check under way or done for the text last checked, so a text is asked about once. */
  private readonly checking: { latest: { text: string; outcome: Promise<CodeOutcome> } | null } = {
    latest: null,
  };

  constructor() {
    const destroyRef = inject(DestroyRef);
    // A link with ?code= opens the field filled in, and checks it at once.
    inject(ActivatedRoute)
      .queryParams.pipe(takeUntilDestroyed(destroyRef))
      .subscribe((params) => {
        const code = typeof params?.code === "string" ? params.code.trim() : "";
        if (!this.shown || code === "") {
          return;
        }
        this.open.set(true);
        this.control.setValue(code);
        void this.check();
      });
    // Changing the text takes away what was said about the text before.
    this.control.valueChanges.pipe(takeUntilDestroyed(destroyRef)).subscribe(() => {
      const shownFor = this.outcome()?.text;
      if (shownFor != null && shownFor !== this.text()) {
        this.outcome.set(null);
        this.said.set(null);
      }
    });
  }

  protected unfold() {
    this.open.set(true);
  }

  private text(): string {
    return this.control.value.trim();
  }

  /** Checks the field's code, once for each text, and says what the server said under it. */
  protected check(): Promise<CodeOutcome | null> {
    const text = this.text();
    if (text === "") {
      this.outcome.set(null);
      this.said.set(null);
      return Promise.resolve(null);
    }
    if (this.checking.latest?.text !== text) {
      this.checking.latest = { text, outcome: this.ask(text) };
    }
    const checking = this.checking.latest;
    return checking.outcome.then((outcome) => {
      if (outcome.kind === "unchecked" && this.checking.latest === checking) {
        // Asked again next time: a minute later it may be checked.
        this.checking.latest = null;
      }
      // Said only while the field still has the text it was asked about.
      if (this.text() === checking.text) {
        this.outcome.set({ text: checking.text, outcome });
        this.said.set(this.words(outcome));
      }
      return outcome;
    });
  }

  private async ask(text: string): Promise<CodeOutcome> {
    try {
      const check = await checkSignupCode(this.apiService, text);
      return check == null ? { kind: "unchecked", message: null } : { kind: "accepted", check };
    } catch (e) {
      if (e instanceof ErrorResponse && e.statusCode === 400) {
        // "That code isn't valid.", "That code has been used up.", or "That code has been turned off."
        return { kind: "refused", message: plainErrorMessage(e) };
      }
      if (e instanceof ErrorResponse && e.statusCode === 404) {
        // A server without codes: nothing to say, and it ignores the code.
        return { kind: "unchecked", message: null };
      }
      return { kind: "unchecked", message: plainErrorMessage(e) };
    }
  }

  private words(outcome: CodeOutcome): { kind: CodeOutcome["kind"]; text: string } | null {
    if (outcome.kind === "accepted") {
      return { kind: "accepted", text: this.i18n.t(codeCheckSentenceKey(outcome.check)) };
    }
    if (outcome.kind === "refused") {
      return { kind: "refused", text: outcome.message };
    }
    return outcome.message == null ? null : { kind: "unchecked", text: outcome.message };
  }

  /**
   * The code to send with sign-up's last step, checked first if it wasn't
   * yet: the server's own spelling of one it accepted, the text of one it
   * couldn't check, and null for none or one it refused. A code refused only
   * now holds the form once, so the person sees why before going on without
   * it.
   */
  async codeToCarry(): Promise<KeykeeperSignupCodeToCarry> {
    const text = this.text();
    if (!this.shown || !this.open() || text === "") {
      return { code: null, stop: false };
    }
    const seenBefore = this.outcome()?.text === text;
    const outcome = await this.check();
    if (outcome == null) {
      return { code: null, stop: false };
    }
    if (outcome.kind === "accepted") {
      return { code: outcome.check.code ?? text, stop: false };
    }
    if (outcome.kind === "refused") {
      return { code: null, stop: !seenBefore };
    }
    return { code: text, stop: false };
  }
}
