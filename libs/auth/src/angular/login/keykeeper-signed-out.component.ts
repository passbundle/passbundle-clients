// Keykeeper: on the sign-in page, that the server signed this device out
// (DESIGN.md, "Signed out by the server").

import { ChangeDetectionStrategy, Component, inject } from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";

import { signedOutLine$ } from "@bitwarden/common/auth/keykeeper/signed-out";
// This import has been flagged as unallowed for this class. It may be involved in a circular dependency loop.
// eslint-disable-next-line no-restricted-imports
import { CalloutModule } from "@bitwarden/components";
import { GlobalStateProvider } from "@bitwarden/state";
import { I18nPipe } from "@bitwarden/ui-common";

@Component({
  selector: "auth-keykeeper-signed-out",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [I18nPipe, CalloutModule],
  template: `
    @if (line(); as key) {
      <bit-callout type="info" [title]="null" data-testid="keykeeper-signed-out">
        {{ key | i18n }}
      </bit-callout>
    }
  `,
})
export class KeykeeperSignedOutComponent {
  protected readonly line = toSignal(signedOutLine$(inject(GlobalStateProvider)), {
    initialValue: null,
  });
}
