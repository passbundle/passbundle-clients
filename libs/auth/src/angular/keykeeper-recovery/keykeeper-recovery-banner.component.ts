// Keykeeper: on the sign-in page, for an email with a recovery waiting on this
// device and this server, "You're getting back into this account. Your vault
// opens on December 18 at 10:41." with "Go to it" (the waiting page), so
// someone who closed the browser doesn't start again (DESIGN.md, "The
// recovery code (D47.1)", "Using it", step 5).

import { ChangeDetectionStrategy, Component, computed, inject, input } from "@angular/core";
import { toObservable, toSignal } from "@angular/core/rxjs-interop";
import { Router } from "@angular/router";
import { switchMap } from "rxjs";

import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
// This import has been flagged as unallowed for this class. It may be involved in a circular dependency loop.
// eslint-disable-next-line no-restricted-imports
import { CalloutModule, LinkModule } from "@bitwarden/components";
import { I18nPipe } from "@bitwarden/ui-common";

import {
  KEYKEEPER_RECOVERY_ROUTES,
  KeykeeperRecoveryService,
  keykeeperRecoveryWhen,
} from "./keykeeper-recovery.service";

@Component({
  selector: "auth-keykeeper-recovery-banner",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [I18nPipe, CalloutModule, LinkModule],
  template: `
    @if (sentence(); as text) {
      <bit-callout type="info" [title]="null" data-testid="keykeeper-recovery-banner">
        <p class="tw-mb-2">{{ text }}</p>
        <button
          type="button"
          bitLink
          linkType="primary"
          data-testid="keykeeper-recovery-banner-go"
          (click)="goToIt()"
        >
          {{ "keykeeperRecoveryGoToIt" | i18n }}
        </button>
      </bit-callout>
    }
  `,
})
export class KeykeeperRecoveryBannerComponent {
  private readonly recovery = inject(KeykeeperRecoveryService);
  private readonly router = inject(Router);
  private readonly i18nService = inject(I18nService);

  /** The email on the sign-in page. */
  readonly email = input<string | null | undefined>("");

  constructor() {
    // What a request's release gave goes once the request has ended.
    void this.recovery.sweep();
  }

  private readonly kept = toSignal(
    toObservable(this.email).pipe(switchMap((email) => this.recovery.kept$(email))),
    { initialValue: null },
  );

  protected readonly sentence = computed(() => {
    const when = keykeeperRecoveryWhen(this.kept()?.endsAt, this.i18nService.translationLocale);
    return when == null
      ? null
      : this.i18nService.t("keykeeperRecoveryGettingBackIn", when.date, when.time);
  });

  protected async goToIt(): Promise<void> {
    if (await this.recovery.resume(this.email() ?? "")) {
      await this.router.navigate([KEYKEEPER_RECOVERY_ROUTES.waiting]);
    }
  }
}
