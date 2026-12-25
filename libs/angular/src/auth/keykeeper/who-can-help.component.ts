import { ChangeDetectionStrategy, Component, computed, input } from "@angular/core";

import { LinkModule } from "@bitwarden/components";
import { I18nPipe } from "@bitwarden/ui-common";

import { injectKeykeeperContact } from "./contact";

/** What they need help with. */
export type KeykeeperHelpWith = "start-over" | "only-owner";

/**
 * Keykeeper: who to ask when nobody can get someone back into their vault, and
 * what that person can do: help them start again with an empty one, never
 * reset a master password (DESIGN.md, "Using it", step 1), or do what an
 * organization's only owner can't without signing in ("Deleting an account",
 * "By the emailed link"). On the service that's a link to the website's
 * Contact page; on anyone else's server it's the person who runs it.
 */
@Component({
  selector: "auth-keykeeper-who-can-help",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [I18nPipe, LinkModule],
  template: `
    @if (sentence(); as sentence) {
      <span data-testid="keykeeper-who-can-help">
        {{ sentence | i18n }}
        @if (contact.where() === "service" && contact.page) {
          <a
            bitLink
            [href]="contact.page"
            target="_blank"
            rel="noreferrer"
            data-testid="keykeeper-contact-us"
            >{{ "keykeeperContactUs" | i18n }}</a
          >
        }
      </span>
    }
  `,
})
export class KeykeeperWhoCanHelpComponent {
  readonly with = input.required<KeykeeperHelpWith>();

  protected readonly contact = injectKeykeeperContact();

  protected readonly sentence = computed(() => {
    const where = this.contact.where();
    if (where == null) {
      return null;
    }
    if (this.with() === "only-owner") {
      return where === "service" ? "keykeeperOnlyOwnerHelp" : "keykeeperOnlyOwnerHelpOwnServer";
    }
    return where === "service" ? "keykeeperStartOverHelp" : "keykeeperStartOverHelpOwnServer";
  });
}
