import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
} from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import { of, switchMap } from "rxjs";

import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { CipherId } from "@bitwarden/common/types/guid";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
import {
  allowedIn,
  mayChangeListedPassword,
} from "@bitwarden/common/vault/keykeeper/password-change";
import {
  HandOffList,
  WALK_RESULT_TONES,
  WALK_RESULT_WORDS,
} from "@bitwarden/common/vault/keykeeper/password-change-hand-off";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import { AsyncActionsModule, BadgeComponent, ButtonModule } from "@bitwarden/components";
import { I18nPipe } from "@bitwarden/ui-common";

import { KeykeeperPasswordChangeHandOffService } from "./password-change-hand-off.service";

/** The logins of a list, in the order it shows them: for the extension's Next. */
export type ChangeOnSiteRows = () => readonly CipherView[] | Promise<readonly CipherView[]>;

/**
 * Keykeeper: "Change on the site" on a row of the offboarding list or one of
 * Health's reports (DESIGN.md, "Assisted password change", "From the web
 * vault, a list at a time"). Shown only where the person may change the
 * login's password that way (rule 6, with the organization's setting), by the
 * permissions in their own vault's copy of it, as the extension judges it: the
 * admin console's copy of an organization's item doesn't say who may edit. It
 * hands the login, with the list's logins the person may change in the order
 * shown, to the browser extension, which opens its own page for the person to
 * start it. Beside it, how the change went, once the extension says.
 */
@Component({
  selector: "app-keykeeper-change-on-site",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AsyncActionsModule, BadgeComponent, ButtonModule, I18nPipe],
  template: `
    @if (available()) {
      <span class="tw-inline-flex tw-items-center tw-justify-end tw-gap-2 tw-whitespace-nowrap">
        @if (result(); as r) {
          <span bitBadge size="small" [variant]="r.tone" data-testid="keykeeper-change-result">
            {{ r.words | i18n }}
          </span>
        }
        <button
          type="button"
          bitButton
          buttonType="secondary"
          size="small"
          [bitAction]="change"
          [attr.aria-label]="'keykeeperChangeOnSiteFor' | i18n: cipher().name"
          data-testid="keykeeper-change-on-site"
        >
          {{ "keykeeperChangeOnSite" | i18n }}
        </button>
      </span>
    }
  `,
})
export class KeykeeperChangeOnSiteComponent {
  private readonly handOff = inject(KeykeeperPasswordChangeHandOffService);
  private readonly organizationService = inject(OrganizationService);
  private readonly cipherService = inject(CipherService);

  readonly cipher = input.required<CipherView>();
  /** Which list the row is on. */
  readonly list = input.required<HandOffList>();
  /** The list's logins, in the order it shows them. */
  readonly rows = input.required<ChangeOnSiteRows>();

  /** The person's organizations, as their sync says, for whether each allows it on its items. */
  private readonly organizations = toSignal(
    inject(AccountService).activeAccount$.pipe(
      switchMap((account) =>
        account == null ? of([]) : this.organizationService.organizations$(account.id),
      ),
    ),
    { initialValue: [] },
  );

  /** The person's own vault, by item id, as their sync says: what they may do with each item. */
  private readonly ownItems = toSignal(
    inject(AccountService).activeAccount$.pipe(
      switchMap((account) =>
        account == null ? of(null) : this.cipherService.ciphers$(account.id),
      ),
    ),
    { initialValue: null },
  );

  protected readonly available = computed(() => this.mayChange(this.cipher()));

  protected readonly result = computed(() => {
    const result = this.handOff.results().get(this.cipher().id);
    return result == null
      ? null
      : { words: WALK_RESULT_WORDS[result], tone: WALK_RESULT_TONES[result] };
  });

  constructor() {
    effect((onCleanup) => {
      if (!this.available()) {
        return;
      }
      onCleanup(this.handOff.watch(this.cipher().id));
    });
  }

  /** Hands the login and its list to the extension. */
  protected readonly change = async () => {
    const ids = (await this.rows()()).filter((row) => this.mayChange(row)).map((row) => row.id);
    await this.handOff.handOff(this.cipher().id, this.list(), ids);
  };

  private mayChange(cipher: CipherView): boolean {
    return mayChangeListedPassword(
      cipher,
      this.ownItems()?.[cipher.id as CipherId],
      allowedIn(this.organizations()),
    );
  }
}
