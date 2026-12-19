import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  effect,
  inject,
  input,
  signal,
} from "@angular/core";

import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { PolicyService } from "@bitwarden/common/admin-console/abstractions/policy/policy.service.abstraction";
import {
  FolderForLine,
  KeykeeperWorkAccountNotice,
  WorkAccountNotice,
} from "@bitwarden/common/admin-console/keykeeper/work-account-notice";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { StateProvider } from "@bitwarden/common/platform/state";
import { ButtonModule, CalloutModule, TypographyModule } from "@bitwarden/components";

function notices(): KeykeeperWorkAccountNotice {
  return new KeykeeperWorkAccountNotice(
    inject(AccountService),
    inject(OrganizationService),
    inject(PolicyService),
    inject(StateProvider),
  );
}

/**
 * Keykeeper: once after unlocking, per account and organization on each device,
 * the sentence saying a work account's contents are the company's, with OK. The
 * web vault's and the extension's vault pages show it. See DESIGN.md, "Work and
 * personal", "Saying plainly what's the company's".
 */
@Component({
  selector: "app-keykeeper-work-account-notice",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonModule, CalloutModule],
  template: `
    @if (notice(); as n) {
      <bit-callout type="info" class="tw-mb-3 tw-block" data-testid="work-account-notice">
        <p class="tw-mb-2">{{ n.sentence }}</p>
        <button bitButton buttonType="primary" type="button" (click)="ok(n)">OK</button>
      </bit-callout>
    }
  `,
})
export class KeykeeperWorkAccountNoticeComponent implements OnInit {
  private readonly notices = notices();
  protected readonly notice = signal<WorkAccountNotice | null>(null);

  async ngOnInit() {
    await this.load();
  }

  async load() {
    try {
      this.notice.set(await this.notices.next());
    } catch {
      // Only words: nothing shows when they can't be worked out.
      this.notice.set(null);
    }
  }

  protected async ok(notice: WorkAccountNotice) {
    this.notice.set(null);
    await this.notices.ok(notice.organizationId);
    // Another organization of the same account may have one of its own.
    await this.load();
  }
}

/**
 * Keykeeper: one line at the top of the person's own folder ("My items"),
 * saying a work account's contents are the company's: the web vault's vault
 * page with the folder chosen, and the extension's list with it picked in its
 * folder filter. See DESIGN.md, "Work and personal", "Saying plainly what's the
 * company's".
 */
@Component({
  selector: "app-keykeeper-own-folder-line",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TypographyModule],
  template: `
    @if (line(); as text) {
      <p bitTypography="body2" class="tw-mb-3 tw-text-muted" data-testid="own-folder-line">
        {{ text }}
      </p>
    }
  `,
})
export class KeykeeperOwnFolderLineComponent {
  readonly folder = input<FolderForLine | undefined>(undefined);

  private readonly notices = notices();
  protected readonly line = signal<string | null>(null);

  constructor() {
    effect(() => {
      void this.show(this.folder());
    });
  }

  /** Counts what the line was asked to show, so a slower answer for an earlier folder is dropped. */
  private readonly asked = { times: 0 };

  async show(folder: FolderForLine | undefined) {
    const asked = ++this.asked.times;
    let text: string | null = null;
    try {
      text = await this.notices.ownFolderSentence(folder);
    } catch {
      text = null;
    }
    if (asked === this.asked.times) {
      this.line.set(text);
    }
  }
}
