import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  computed,
  inject,
  input,
  output,
  signal,
} from "@angular/core";
import { RouterLink } from "@angular/router";

import { BannerModule, LinkModule } from "@bitwarden/components";

import { KeykeeperWayBackService, WayBack } from "./way-back.service";

/** What the reminder says. */
export const WAY_BACK_REMINDER = {
  nobody: "If you forget your master password, nobody can reset it for you.",
  onlyOwner: (name: string) =>
    `You're the only owner of ${name}, and its account recovery covers everyone but you.`,
  make: "Make a recovery code",
  addOwner: "Add a second owner",
  noThanks: "No thanks",
} as const;

/**
 * Keykeeper: a quiet reminder for someone nobody could get back into their
 * vault, until they have a way back or say No thanks, which hides it for good
 * on every device. The server decides who sees it. On the vault page it's for
 * anyone; on an organization's Members page, given the organization, only for
 * its only owner, whom that organization's account recovery doesn't cover.
 * Nothing shows when the server can't be asked. See DESIGN.md, "Nobody signs
 * up without a way back in, or being told".
 */
@Component({
  selector: "app-keykeeper-way-back-reminder",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BannerModule, LinkModule, RouterLink],
  template: `
    @if (shown()) {
      <bit-banner
        variant="primary"
        icon="bwi-key"
        [useAlertRole]="false"
        data-testid="way-back-reminder"
      >
        {{ words.nobody }}
        @if (owned(); as org) {
          {{ words.onlyOwner(org.name) }}
        }
        <a bitLink linkType="secondary" routerLink="/settings/security/getting-back-in">{{
          words.make
        }}</a>
        ·
        @if (owned(); as org) {
          @if (organizationId() != null) {
            <button type="button" bitLink linkType="secondary" (click)="addOwner.emit()">
              {{ words.addOwner }}
            </button>
          } @else {
            <a bitLink linkType="secondary" [routerLink]="['/organizations', org.id, 'members']">{{
              words.addOwner
            }}</a>
          }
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
  /** On an organization's Members page, that organization. */
  readonly organizationId = input<string | null>(null);
  /** Add a second owner was picked on the Members page itself. */
  readonly addOwner = output<void>();

  private readonly wayBack = inject(KeykeeperWayBackService);
  protected readonly words = WAY_BACK_REMINDER;
  protected readonly found = signal<WayBack | null>(null);

  /** The business to name: this page's, or the first they're the only owner of. */
  protected readonly owned = computed(() => {
    const id = this.organizationId();
    const all = this.found()?.onlyOwnerOf ?? [];
    return id == null ? (all[0] ?? null) : (all.find((org) => org.id === id) ?? null);
  });

  protected readonly shown = computed(
    () => this.found()?.remind === true && (this.organizationId() == null || this.owned() != null),
  );

  async ngOnInit() {
    this.found.set(await this.wayBack.load());
  }

  protected async noThanks() {
    this.found.set(null);
    try {
      await this.wayBack.noThanks();
    } catch {
      // It shows again the next time the page opens; nothing waits on it.
    }
  }
}
