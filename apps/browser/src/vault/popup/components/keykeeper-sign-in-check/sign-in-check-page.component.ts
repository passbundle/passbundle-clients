import { ChangeDetectionStrategy, Component, inject, OnInit, signal } from "@angular/core";
import { ActivatedRoute } from "@angular/router";
import { firstValueFrom } from "rxjs";

import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { getUserId } from "@bitwarden/common/auth/services/account.service";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
import { passwordChangeWebsite } from "@bitwarden/common/vault/keykeeper/password-change";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import { TypographyModule } from "@bitwarden/components";
import { I18nPipe } from "@bitwarden/ui-common";
import { KeykeeperSignInCheckComponent } from "@bitwarden/vault";

import { PopupHeaderComponent } from "../../../../platform/popup/layout/popup-header.component";
import { PopupPageComponent } from "../../../../platform/popup/layout/popup-page.component";

/**
 * Keykeeper: the extension's own page for a login the web vault handed over
 * for "Check sign-in" (DESIGN.md, "Assisted password change", "Check
 * sign-in"): what the check does, the last result, and Check sign-in, which
 * is the click that starts it.
 */
@Component({
  selector: "app-keykeeper-sign-in-check-page",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    I18nPipe,
    KeykeeperSignInCheckComponent,
    PopupHeaderComponent,
    PopupPageComponent,
    TypographyModule,
  ],
  template: `
    <popup-page>
      <popup-header
        slot="header"
        [pageTitle]="'keykeeperSignInCheck' | i18n"
        showBackButton
      ></popup-header>
      <section class="tw-px-1 tw-py-2" data-testid="keykeeper-sign-in-check-page">
        @if (cipher(); as item) {
          <h2 bitTypography="h5" class="tw-mb-1">{{ item.name }}</h2>
          <p bitTypography="body2">{{ "keykeeperSignInCheckPageText" | i18n: site() }}</p>
          <vault-keykeeper-sign-in-check [cipher]="item" />
        } @else if (loaded()) {
          <p bitTypography="body2">{{ "keykeeperSignInCheckPageNone" | i18n }}</p>
        }
      </section>
    </popup-page>
  `,
})
export class KeykeeperSignInCheckPageComponent implements OnInit {
  private readonly accountService = inject(AccountService);
  private readonly cipherService = inject(CipherService);
  private readonly route = inject(ActivatedRoute);

  protected readonly cipher = signal<CipherView | null>(null);
  protected readonly loaded = signal(false);
  protected readonly site = signal("");

  async ngOnInit() {
    const cipherId = this.route.snapshot.queryParamMap.get("cipherId");
    const userId = await firstValueFrom(this.accountService.activeAccount$.pipe(getUserId));
    const ciphers = await this.cipherService.getAllDecrypted(userId);
    const cipher = ciphers.find((c) => c.id === cipherId) ?? null;
    this.cipher.set(cipher);
    const website = cipher == null ? null : passwordChangeWebsite(cipher.login?.uris);
    this.site.set(website == null ? "" : new URL(website).host);
    this.loaded.set(true);
  }
}
