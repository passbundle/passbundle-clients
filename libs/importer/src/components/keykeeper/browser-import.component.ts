import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  OnInit,
  output,
  signal,
} from "@angular/core";
import { firstValueFrom } from "rxjs";

import { PolicyService } from "@bitwarden/common/admin-console/abstractions/policy/policy.service.abstraction";
import { PolicyType } from "@bitwarden/common/admin-console/enums";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { getUserId } from "@bitwarden/common/auth/services/account.service";
import { plainErrorMessage } from "@bitwarden/common/platform/keykeeper/plain-errors";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import {
  AsyncActionsModule,
  ButtonModule,
  CalloutModule,
  DialogService,
  TypographyModule,
} from "@bitwarden/components";

import { ImportResult } from "../../models/import-result";
import { ImportServiceAbstraction } from "../../services";

import {
  BrowserId,
  browsersFor,
  deleteSteps,
  detectBrowser,
  detectComputer,
  guideFor,
  isEmptyPasswordExport,
  PreparedImport,
  prepareImport,
} from "./browser-import";
import { KeykeeperSortedImport, SortTarget } from "./sorted-import";
import {
  decide,
  notReadyText,
  outcomeLines,
  pickItems,
  splitImport,
  unlockText,
  weakAndReused,
} from "./work-personal-import";
import { reviewUnsure } from "./work-personal-review-dialog.component";

/**
 * Keykeeper: guided import from a browser's own password manager, the same in
 * the web vault and the extension. It shows the export steps for the person's
 * browser and computer, imports the file with upstream's importer for that
 * browser into their own vault, leaves out what's already there, sets aside
 * logins whose password differs, and then says to delete the export. See
 * browser-import.ts and DESIGN.md, "Browser import". Where an organization's
 * policy keeps items out of Personal, it sorts each login first: work ones
 * into the person's own folder, personal ones into their personal account
 * when it's unlocked here, and unsure ones on a short review (DESIGN.md,
 * "Work and personal", "Imports sort before saving"). Where this app can't
 * sort, it says so first, and what to do.
 */
@Component({
  selector: "tools-keykeeper-browser-import",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AsyncActionsModule, ButtonModule, CalloutModule, TypographyModule],
  template: `
    <section class="tw-max-w-2xl" data-testid="browser-import">
      @if (personalBlocked()) {
        <bit-callout type="info" data-testid="browser-import-blocked">
          Your organization keeps everyone's items in its shared folders, so this can't import into
          Personal. Ask an admin for a shared folder you can add to, then import into it with Import
          and export in the web vault.
        </bit-callout>
      } @else if (notReady(); as message) {
        <bit-callout type="info" data-testid="browser-import-not-ready">{{ message }}</bit-callout>
      } @else if (sortedLines(); as lines) {
        <h2 bitTypography="h4">Imported from {{ guide().name }}</h2>
        @for (line of lines; track $index) {
          <p bitTypography="body1" data-testid="browser-import-sorted-line">{{ line }}</p>
        }
        <bit-callout type="warning" title="Delete the export now">
          It has every password in plain text. {{ deleteText() }}
        </bit-callout>
        <p bitTypography="body2" data-testid="browser-import-turn-off">
          So {{ guide().name }} stops offering to save passwords: {{ guide().turnOff }}
        </p>
        <button bitButton buttonType="primary" type="button" (click)="done.emit()">Done</button>
      } @else if (summary(); as s) {
        <h2 bitTypography="h4">Imported from {{ guide().name }}</h2>
        <p bitTypography="body1" data-testid="browser-import-summary">{{ summaryText(s) }}</p>
        <bit-callout type="warning" title="Delete the export now">
          It has every password in plain text. {{ deleteText() }}
        </bit-callout>
        <p bitTypography="body2" data-testid="browser-import-turn-off">
          So {{ guide().name }} stops offering to save passwords: {{ guide().turnOff }}
        </p>
        <button bitButton buttonType="primary" type="button" (click)="done.emit()">Done</button>
      } @else {
        <p bitTypography="body1">
          Bring your saved passwords over from your browser: export them there, then choose the file
          here.
        </p>
        <div
          class="tw-mb-4 tw-flex tw-flex-wrap tw-gap-2"
          role="radiogroup"
          aria-label="Your browser"
        >
          @for (id of browsers(); track id) {
            <button
              bitButton
              type="button"
              role="radio"
              [buttonType]="id === browser() ? 'primary' : 'secondary'"
              [attr.aria-checked]="id === browser()"
              (click)="choose(id)"
            >
              {{ nameOf(id) }}
            </button>
          }
        </div>
        <h2 bitTypography="h5">1. Export your passwords from {{ guide().name }}</h2>
        <ol
          class="tw-mb-3 tw-ps-6"
          [style.list-style-type]="'decimal'"
          data-testid="browser-import-steps"
        >
          @for (step of guide().steps; track step) {
            <li bitTypography="body2">{{ step }}</li>
          }
        </ol>
        @if (canOpen()) {
          <button
            bitButton
            buttonType="secondary"
            type="button"
            class="tw-mb-4"
            (click)="openPasswordsPage()!(guide().passwordsPage!)"
          >
            Open {{ guide().name }}'s passwords
          </button>
        }
        <h2 bitTypography="h5">2. Choose the file</h2>
        <p bitTypography="body2">
          It's called {{ guide().fileName }}, unless you named it something else.
        </p>
        <input
          type="file"
          accept=".csv,text/csv"
          class="tw-mb-4 tw-block"
          aria-label="The exported file"
          data-testid="browser-import-file"
          (change)="pick($event)"
        />
        @if (unlockNotice(); as notice) {
          <bit-callout type="info" data-testid="browser-import-unlock">{{ notice }}</bit-callout>
        }
        @if (error(); as message) {
          <bit-callout type="danger" data-testid="browser-import-error">{{ message }}</bit-callout>
        }
        <button
          bitButton
          buttonType="primary"
          type="button"
          [disabled]="file() == null"
          [bitAction]="importFile"
        >
          Import
        </button>
      }
    </section>
  `,
})
export class KeykeeperBrowserImportComponent implements OnInit {
  /**
   * Opens the browser's passwords page, where the app may (the extension can
   * open a Chromium browser's own pages; a web page can't).
   */
  readonly openPasswordsPage = input<((url: string) => void) | null>(null);
  readonly done = output<void>();
  /** The browser to start on, where it's offered (Safari for Apple Passwords, say). */
  readonly startWith = input<BrowserId | null>(null);

  private readonly userAgent = globalThis.navigator?.userAgent ?? "";
  private readonly computer = detectComputer(this.userAgent);
  private readonly detected = detectBrowser(
    this.userAgent,
    (
      globalThis.navigator as Navigator & { userAgentData?: { brands?: { brand: string }[] } }
    )?.userAgentData?.brands?.map((b) => b.brand) ?? [],
  );

  protected readonly browsers = signal(browsersFor(this.computer));
  protected readonly browser = signal<BrowserId>(
    this.browsers().includes(this.detected) ? this.detected : "chrome",
  );
  protected readonly guide = computed(() => guideFor(this.browser(), this.computer));
  protected readonly canOpen = computed(
    () =>
      this.openPasswordsPage() != null &&
      this.browser() === this.detected &&
      this.guide().passwordsPage?.startsWith(`${this.browser()}://`) === true,
  );
  protected readonly file = signal<File | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly summary = signal<PreparedImport | null>(null);
  /**
   * An organization's policy keeps items out of Personal, where this imports,
   * and this app can't sort the import (DESIGN.md, "Work and personal").
   */
  protected readonly personalBlocked = signal(false);
  /** Where a sorted import goes, when the policy binds the person and this app sorts. */
  private readonly sortTarget = signal<SortTarget | null>(null);
  /** The person's own folder isn't made yet: nothing is read until it is. */
  protected readonly notReady = signal<string | null>(null);
  /** Their personal account is signed in here but locked. */
  protected readonly unlockNotice = signal<string | null>(null);
  /** A sorted import's last screen. */
  protected readonly sortedLines = signal<string[] | null>(null);

  private readonly sorter = inject(KeykeeperSortedImport, { optional: true });
  private readonly dialogService = inject(DialogService, { optional: true });

  constructor(
    private readonly importService: ImportServiceAbstraction,
    private readonly cipherService: CipherService,
    private readonly accountService: AccountService,
    private readonly policyService: PolicyService,
  ) {}

  async ngOnInit() {
    const start = this.startWith();
    if (start != null && this.browsers().includes(start)) {
      this.browser.set(start);
    }
    const userId = await firstValueFrom(this.accountService.activeAccount$.pipe(getUserId));
    const binds = await firstValueFrom(
      this.policyService.policyAppliesToUser$(PolicyType.OrganizationDataOwnership, userId),
    );
    const target = binds ? await this.sorter?.target() : null;
    if (target == null) {
      this.personalBlocked.set(binds);
      return;
    }
    this.showTarget(target);
  }

  /** Where the import goes, with what's in its way. */
  private showTarget(target: SortTarget | null) {
    this.sortTarget.set(target);
    this.personalBlocked.set(target == null);
    this.notReady.set(
      target != null && target.ownFolder == null ? notReadyText(target.organization.name) : null,
    );
    const account = target?.personalAccount;
    this.unlockNotice.set(account != null && !account.unlocked ? unlockText(account.email) : null);
  }

  protected nameOf(id: BrowserId): string {
    return guideFor(id, this.computer).name;
  }

  protected choose(id: BrowserId) {
    this.browser.set(id);
    this.error.set(null);
  }

  protected pick(event: Event) {
    this.file.set((event.target as HTMLInputElement).files?.[0] ?? null);
    this.error.set(null);
  }

  protected deleteText(): string {
    return deleteSteps(this.file()?.name ?? this.guide().fileName, this.computer);
  }

  protected summaryText(s: PreparedImport): string {
    const logins = (n: number) => (n === 1 ? "1 login" : `${n} logins`);
    const parts = [`Imported ${logins(s.added + s.toCheck)}.`];
    if (s.alreadyThere > 0) {
      parts.push(`${s.alreadyThere === 1 ? "1 was" : `${s.alreadyThere} were`} already here.`);
    }
    if (s.toCheck > 0) {
      parts.push(
        `${s.toCheck === 1 ? "1 has" : `${s.toCheck} have`} a different password from a login you have for the same site, so ${s.toCheck === 1 ? "it's" : "they're"} in the folder "${this.checkFolder()}" for you to compare.`,
      );
    }
    if (s.empty > 0) {
      parts.push(
        `${s.empty === 1 ? "1 had" : `${s.empty} had`} no password and ${s.empty === 1 ? "was" : "were"} skipped.`,
      );
    }
    return parts.join(" ");
  }

  private checkFolder(): string {
    return `Check these: from ${this.guide().name}`;
  }

  protected readonly importFile = async () => {
    const file = this.file();
    if (file == null) {
      return;
    }
    const guide = this.guide();
    const importer = this.importService.getImporter(guide.format, () => Promise.resolve(""), null);
    const text = await file.text();
    const parsed = await importer.parse(text).catch((): ImportResult | null => null);
    if (parsed == null || !parsed.success || parsed.ciphers.length === 0) {
      this.error.set(
        isEmptyPasswordExport(text)
          ? `That export has no passwords in it. If ${guide.name} has saved passwords, export again with the steps above; if it has none, there's nothing to bring over.`
          : `That file doesn't look like a ${guide.name} export. Export again with the steps above, or choose your browser above if it's a different one.`,
      );
      return;
    }
    if (this.sortTarget() != null) {
      // As it is now: the personal account may have been unlocked, or the
      // folder made, since this opened.
      const target = await this.sorter?.target();
      this.showTarget(target ?? null);
      if (target != null) {
        await this.importSorted(target, parsed);
      }
      return;
    }
    const userId = await firstValueFrom(this.accountService.activeAccount$.pipe(getUserId));
    const prepared = prepareImport(
      parsed,
      await this.cipherService.getAllDecrypted(userId),
      this.checkFolder(),
    );
    if (prepared.result.ciphers.length > 0) {
      try {
        await this.importService.importImportResult(prepared.result);
      } catch (e) {
        // The server's reason (an organization's policy, say), in plain words.
        this.error.set(plainErrorMessage(e));
        return;
      }
    }
    this.summary.set(prepared);
  };

  /**
   * Into a work account the policy binds: sorts each login, asks about the
   * unsure ones, then saves the work ones into the person's own folder and
   * the personal ones into their personal account, each compared with the
   * account it goes to (DESIGN.md, "Work and personal").
   */
  private async importSorted(target: SortTarget, parsed: ImportResult) {
    const sorter = this.sorter;
    if (sorter == null || target.ownFolder == null) {
      return;
    }
    const withPassword: number[] = [];
    let empty = 0;
    parsed.ciphers.forEach((cipher, index) => {
      if ((cipher.login?.password ?? "") === "") {
        empty++;
      } else {
        withPassword.push(index);
      }
    });
    const candidates = pickItems(parsed, withPassword);
    const split = splitImport(candidates.ciphers, target.work, target.personal);
    let choices: ("work" | "personal" | "skip")[] = [];
    if (split.review.length > 0) {
      if (this.dialogService == null) {
        return;
      }
      const answer = await reviewUnsure(this.dialogService, {
        rows: split.review,
        personalOffered: target.personal != null,
      });
      if (answer == null) {
        return;
      }
      choices = answer;
    }
    const decided = decide(split, choices);
    const toPersonal = target.personal != null;
    // What each account has on its server now, before anything is saved.
    let workHas: CipherView[];
    let personalHas: CipherView[];
    try {
      workHas = await sorter.workItems(target);
      personalHas = toPersonal ? await sorter.personalItems(target) : [];
    } catch (e) {
      this.error.set(plainErrorMessage(e));
      return;
    }
    const work = prepareImport(pickItems(candidates, decided.work), workHas, null);
    const personal = toPersonal
      ? prepareImport(pickItems(candidates, decided.personal), personalHas, null)
      : null;
    try {
      await sorter.save(target, work.result, personal?.result.ciphers ?? []);
    } catch (e) {
      this.error.set(plainErrorMessage(e));
      return;
    }
    const health = weakAndReused(
      [work.result.ciphers, personal?.result.ciphers ?? []],
      sorter.scorer(),
    );
    this.sortedLines.set(
      outcomeLines({
        organizationName: target.organization.name,
        source: { browser: this.guide().name },
        work: work.added + work.toCheck,
        differs: work.toCheck,
        personal: personal == null ? 0 : personal.added + personal.toCheck,
        personalEmail: target.personalAccount?.email ?? null,
        notImported: toPersonal ? 0 : decided.personal.length,
        skipped: decided.skipped,
        alreadyThere: work.alreadyThere + (personal?.alreadyThere ?? 0),
        empty,
        weak: health.weak,
        reused: health.reused,
      }),
    );
  }
}
