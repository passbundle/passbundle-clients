// Keykeeper: on the sign-in page, that the server signed this device out,
// and why when it said: who requires two-step login (DESIGN.md, "Signed out by
// the server").

import { ChangeDetectionStrategy, Component, computed, inject } from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";

import { signedOutLine$ } from "@bitwarden/common/auth/keykeeper/signed-out";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
// This import has been flagged as unallowed for this class. It may be involved in a circular dependency loop.
// eslint-disable-next-line no-restricted-imports
import { CalloutModule } from "@bitwarden/components";
import { GlobalStateProvider } from "@bitwarden/state";

import { keykeeperNamesPhrase } from "../two-step/keykeeper-two-step-setup";

@Component({
  selector: "auth-keykeeper-signed-out",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CalloutModule],
  template: `
    @if (said(); as said) {
      <bit-callout type="info" [title]="null" data-testid="keykeeper-signed-out">
        {{ said }}
      </bit-callout>
    }
  `,
})
export class KeykeeperSignedOutComponent {
  private readonly i18nService = inject(I18nService);
  private readonly line = toSignal(signedOutLine$(inject(GlobalStateProvider)), {
    initialValue: null,
  });
  protected readonly said = computed(() => {
    const line = this.line();
    return line == null ? null : this.i18nService.t(line.key, keykeeperNamesPhrase(line.names));
  });
}
