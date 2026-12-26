import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  computed,
  inject,
  signal,
} from "@angular/core";
import { firstValueFrom } from "rxjs";

import {
  KeykeeperWayBackService,
  WAY_BACK_REMINDER,
  WayBack,
} from "@bitwarden/angular/auth/keykeeper/way-back/way-back.service";
import { EnvironmentService } from "@bitwarden/common/platform/abstractions/environment.service";
import { BannerModule, LinkModule } from "@bitwarden/components";

import { BrowserApi } from "../../platform/browser/browser-api";

/**
 * Keykeeper: in the popup's vault, the web vault's reminder for someone nobody
 * could get back in, in the same words, until they have a way back or say No
 * thanks, which hides it for good on every device. The server decides who
 * sees it. What it offers is in the web vault, so it opens there. It's only
 * ever on the popup's own vault page, never on a website or over a prompt to
 * fill or save. See DESIGN.md, "Nobody signs up without a way back in, or
 * being told".
 */
@Component({
  selector: "app-keykeeper-way-back-reminder",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BannerModule, LinkModule],
  template: `
    @if (found()?.remind) {
      <bit-banner
        variant="primary"
        icon="bwi-key"
        [useAlertRole]="false"
        data-testid="way-back-reminder"
      >
        {{ words.nobody }}
        @if (owned(); as org) {
          {{ words.onlyOwner(org.name) }} {{ words.adminCant }}
        }
        <button type="button" bitLink linkType="secondary" (click)="makeRecoveryCode()">
          {{ words.make }}
        </button>
        ·
        @if (owned(); as org) {
          <button type="button" bitLink linkType="secondary" (click)="addOwner(org.id)">
            {{ words.addOwner }}
          </button>
          ·
        }
        <button type="button" bitLink linkType="secondary" (click)="noThanks()">
          {{ words.noThanks }}
        </button>
      </bit-banner>
    }
  `,
})
export class KeykeeperWayBackReminderComponent implements OnInit {
  private readonly wayBack = inject(KeykeeperWayBackService);
  private readonly environmentService = inject(EnvironmentService);
  protected readonly words = WAY_BACK_REMINDER;
  protected readonly found = signal<WayBack | null>(null);
  private readonly asked = signal(false);

  /** Whether it has something to say; null until the server has answered. */
  readonly showing = computed(() => (this.asked() ? this.found()?.remind === true : null));

  /** The business to name: the first they're the only owner of. */
  protected readonly owned = computed(() => this.found()?.onlyOwnerOf[0] ?? null);

  async ngOnInit() {
    this.found.set(await this.wayBack.load());
    this.asked.set(true);
  }

  protected makeRecoveryCode() {
    return this.openWebVault("/settings/security/getting-back-in");
  }

  protected addOwner(organizationId: string) {
    return this.openWebVault(`/organizations/${organizationId}/members`);
  }

  protected async noThanks() {
    this.found.set(null);
    try {
      await this.wayBack.noThanks();
    } catch {
      // It shows again the next time the popup opens; nothing waits on it.
    }
  }

  private async openWebVault(route: string) {
    const environment = await firstValueFrom(this.environmentService.environment$);
    const webVault = environment.getWebVaultUrl().replace(/\/+$/, "");
    await BrowserApi.createNewTab(`${webVault}/#${route}`);
  }
}
