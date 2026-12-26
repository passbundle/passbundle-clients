import { ChangeDetectionStrategy, Component, computed, input, signal } from "@angular/core";

import {
  INSTALL_COMMAND_REFUSED,
  InstallCommandParts,
  installOptionsFor,
  InstallPlatform,
  installSteps,
  MAC_PROFILE_SCRIPT,
  PhoneSetting,
  phoneSettings,
} from "@bitwarden/admin-console/common";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { periodAfter } from "@bitwarden/common/platform/keykeeper/period-after";
import { ToastService } from "@bitwarden/components";

import { SharedModule } from "../../shared";

/** The command's parts, with the organization's fingerprint phrase from the same key. */
export type ShownInstallParts = InstallCommandParts & { phrase?: string[] | null };

/**
 * Keykeeper: an install command to copy, for Windows, Mac, or Linux, each
 * carrying the same server, token, join secret, and key fingerprint, checked
 * and quoted for the shell that runs it (install-command.ts). A Mac takes
 * managed settings only from a profile an MDM installs, so its command makes
 * that profile, and a second one installs the app. Below it, what a phone's
 * MDM sets for our app: the same server and key fingerprint, under the keys
 * the phone apps read (install-command.ts, phoneSettings). A checkbox pins
 * the extension to the browsers' toolbar (DESIGN.md, "Pinned to the
 * toolbar"): for Windows and Linux it's ticked each time, and unticked adds
 * the flag that leaves it unpinned; for the Mac it's a choice of its own,
 * unticked each time, and ticked adds --pin, since a second profile's
 * extension settings can replace the MDM's own without anyone noticing,
 * which a note on the Mac's tab says. Another, off each time, adds the flag
 * that allows vaults that are only on the device to each command, and
 * `local_vaults` to the phone settings (DESIGN.md, "The managed setting
 * (piece 6)"). Used by the MSP console for each client and by a company's
 * own Settings page, so whoever sees the command sees them, and nobody else.
 * "What people will notice" says, before anyone runs it, what it does to the
 * people at those computers: their personal browser profiles, the passwords
 * their browsers saved, and how to undo it. Each point is from the browsers'
 * own policy documentation or source (DESIGN.md, "What people will notice").
 * See DESIGN.md, "Onboarding through the RMM" and "Enrolling at unlock".
 */
@Component({
  selector: "app-keykeeper-install-command",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SharedModule],
  template: `
    <div class="tw-mb-3">
      <bit-toggle-group
        [selected]="platform()"
        (selectedChange)="platform.set($event)"
        label="The computers it's for"
        [attr.data-testid]="testId('platform')"
      >
        <bit-toggle value="windows">Windows</bit-toggle>
        <bit-toggle value="macos">Mac</bit-toggle>
        <bit-toggle value="linux">Linux</bit-toggle>
      </bit-toggle-group>
    </div>
    @switch (platform()) {
      @case ("windows") {
        <p bitTypography="body2">
          Run this on {{ whose() }} Windows computers as an administrator, from your RMM, Intune, or
          group policy, in the folder with our install script, {{ scripts.windows }}. It turns off
          the browsers' own password saving, and installs the extension once it's in the Chrome and
          Edge stores, with this server filled in. Anyone who then signs in joins {{ joins()
          }}{{ periodAfter(joins()) }}
        </p>
      }
      @case ("macos") {
        <p bitTypography="body2">
          A Mac takes two steps: macOS takes managed settings only from a configuration profile that
          an MDM installs. First, run this on your own Mac, in the folder with our
          {{ profileScript }} script, and upload the {{ scripts.macProfile }} it makes to your MDM
          (such as Intune, Jamf, or Kandji) for {{ whose() }} Macs. The profile turns off the
          browsers' own password saving, and installs the extension once it's in the Chrome and Edge
          stores, with this server filled in. Anyone who then signs in joins {{ joins()
          }}{{ periodAfter(joins()) }}
        </p>
        <bit-callout type="warning" [title]="null" [attr.data-testid]="testId('mac-pin-note')">
          If your MDM already manages Chrome or Edge extensions, leave Pin unticked and add
          {{ productName }}'s pin to that profile instead.
        </bit-callout>
      }
      @case ("linux") {
        <p bitTypography="body2">
          Run this on {{ whose() }} Linux computers as root, from your RMM, in the folder with our
          install script, {{ scripts.unix }}. It turns off the browsers' own password saving, and
          installs the extension once it's in the Chrome and Edge stores, with this server filled
          in. Anyone who then signs in joins {{ joins() }}{{ periodAfter(joins()) }} With the app's
          folder from our package next to the script, it installs the app too.
        </p>
      }
    }
    <section class="tw-mb-4" [attr.data-testid]="testId('notice')">
      <h4 bitTypography="h6">What people will notice</h4>
      <ul class="tw-mb-2 tw-list-disc tw-ps-5 tw-text-sm">
        <li>
          This reaches every browser profile on the computer, personal ones too. It stays on that
          computer: people's own Google, Microsoft, and Mozilla accounts, and their other computers,
          don't change.
        </li>
        <li>
          Chrome, Edge, and Firefox stop offering to save passwords, and people can't turn that back
          on. The exception is an Edge profile signed in with a personal Microsoft account: Edge
          keeps offering there.
          @if (platform() === "linux") {
            Firefox from Flatpak, or one installed with policies of its own, isn't changed either.
          }
        </li>
        <li>
          Passwords already saved aren't deleted, and Chrome and Edge still fill them. Firefox stops
          filling them and hides its saved-passwords page, so bring those in with the
          {{ productName }} app, which reads them from Firefox directly.
        </li>
        <li>
          Once the extension is in the stores, it goes into every Chrome and Edge profile, and
          people can't remove it or turn it off.
        </li>
        <li [attr.data-testid]="testId('undo')">
          @switch (platform()) {
            @case ("windows") {
              To undo all of it, run <code>{{ undo() }}</code> as an administrator.
            }
            @case ("macos") {
              To undo all of it, remove the profile from your MDM, and run
              <code>{{ undo() }}</code> as root.
            }
            @case ("linux") {
              To undo all of it, run <code>{{ undo() }}</code> as root.
            }
          }
          The browsers offer to save passwords again, the extension and the app go, and what people
          saved in {{ productName }} stays in their accounts.
        </li>
      </ul>
      <!-- A link to the rollout guide goes here once its page is live. -->
      <p bitTypography="body2" class="tw-mb-0 tw-font-semibold">Tell people before you run it.</p>
    </section>
    @if (autofillOff()) {
      <p bitTypography="body2" [attr.data-testid]="testId('autofill-off')">
        It also turns off the browsers' own card and address autofill, as this organization's
        setting says, in every profile on the computer, except an Edge profile signed in with a
        personal Microsoft account.
      </p>
    }
    <div class="tw-mb-3">
      <label class="tw-flex tw-items-center tw-gap-2">
        <input
          type="checkbox"
          bitCheckbox
          [checked]="pinned()"
          (change)="togglePin()"
          [attr.data-testid]="testId('pin')"
        />
        <span bitTypography="body2">Pin {{ productName }} to the browser's toolbar</span>
      </label>
      @if (platform() === "macos") {
        <p bitTypography="helper" class="tw-mb-0" [attr.data-testid]="testId('pin-help')">
          Only if your MDM doesn't already manage Chrome or Edge extensions; otherwise add
          {{ productName }}'s pin to that profile.
        </p>
      } @else {
        <p bitTypography="helper" class="tw-mb-0" [attr.data-testid]="testId('pin-help')">
          Chrome and Edge show its icon next to the address bar, so people can see whether it's
          locked, and they can't hide it, except in an Edge profile signed in with a personal
          Microsoft account. Unticked, the command takes away a pin an earlier one set.
        </p>
      }
    </div>
    <div class="tw-mb-3">
      <label class="tw-flex tw-items-center tw-gap-2">
        <input
          type="checkbox"
          bitCheckbox
          [checked]="allowLocalVaults()"
          (change)="allowLocalVaults.set(!allowLocalVaults())"
          [attr.data-testid]="testId('local-vaults')"
        />
        <span bitTypography="body2">Allow offline vaults on these devices</span>
      </label>
      <p bitTypography="helper" class="tw-mb-0">
        People can then make a vault that stays on their computer or phone and never reaches this
        server. Without it, our apps don't let them make one on devices this command or the phone
        settings below set up, and one that's already there can be opened and backed up, but not
        changed.
      </p>
    </div>
    @if (steps(); as s) {
      <pre
        class="tw-whitespace-pre-wrap tw-break-all tw-rounded tw-bg-background-alt tw-p-3 tw-text-sm"
        [attr.data-testid]="testId('command')"
        [attr.data-platform]="platform()"
        >{{ s.command }}</pre>
      <div class="tw-mb-3 tw-flex tw-gap-2">
        <button bitButton buttonType="secondary" type="button" (click)="copy(s.command, 'command')">
          {{ platform() === "macos" ? "Copy profile command" : "Copy command" }}
        </button>
      </div>
      @if (s.app; as app) {
        <p bitTypography="body2">
          Then, to install the app and its desktop agent too, run our install script,
          {{ scripts.unix }}, as root from your RMM or MDM, with the app from our package next to
          it. It carries nothing secret: the profile has the rest.
        </p>
        <pre
          class="tw-whitespace-pre-wrap tw-break-all tw-rounded tw-bg-background-alt tw-p-3 tw-text-sm"
          [attr.data-testid]="testId('app-command')"
          >{{ app }}</pre>
        <div class="tw-mb-3 tw-flex tw-gap-2">
          <button bitButton buttonType="secondary" type="button" (click)="copy(app, 'app')">
            Copy app command
          </button>
        </div>
      }
    } @else {
      <p
        bitTypography="body2"
        class="tw-text-danger"
        [attr.data-testid]="testId('command-refused')"
      >
        {{ refused }}
      </p>
    }
    @if (parts()?.phrase; as phrase) {
      <p bitTypography="helper" [attr.data-testid]="testId('phrase')">
        People who join see {{ joins() }}'s fingerprint phrase, to check with you:
        <span class="tw-font-mono">{{ phrase.join("-") }}</span>
      </p>
    }
    @if (phones(); as settings) {
      <div class="tw-mt-4" [attr.data-testid]="testId('phones')">
        <p bitTypography="body2">{{ "keykeeperPhoneSettingsWhere" | i18n }}</p>
        @for (setting of settings; track setting.key) {
          <div
            class="tw-mb-2 tw-flex tw-flex-wrap tw-items-center tw-gap-2"
            [attr.data-testid]="testId('phone-setting')"
            [attr.data-key]="setting.key"
          >
            <code class="tw-text-sm tw-font-semibold">{{ setting.key }}</code>
            <code
              class="tw-break-all tw-rounded tw-bg-background-alt tw-px-3 tw-py-2 tw-text-sm"
              [attr.data-testid]="testId('phone-value')"
              >{{ setting.value }}</code
            >
            <button
              bitButton
              buttonType="secondary"
              type="button"
              [attr.aria-label]="'keykeeperPhoneSettingCopyLabel' | i18n: setting.key"
              (click)="copySetting(setting)"
            >
              {{ "keykeeperPhoneSettingCopy" | i18n }}
            </button>
          </div>
        }
      </div>
    }
  `,
})
export class KeykeeperInstallCommandComponent {
  /** The command's enrollment token. */
  readonly token = input.required<string>();
  /** The join secret and key fingerprint; null for a command made before them. */
  readonly parts = input<ShownInstallParts | null>(null);
  /** The server the command names: this web vault's. */
  readonly serverUrl = input.required<string>();
  /** Whose computers, such as "Acme Dental's" or "your organization's". */
  readonly whose = input.required<string>();
  /** What people join, such as "Acme Dental" or "the organization". */
  readonly joins = input.required<string>();
  /** The start of each test id, such as "msp-install". */
  readonly testIdPrefix = input.required<string>();
  /** The organization's browser autofill setting, from the server; off adds the scripts' options. */
  readonly browserAutofill = input<string | undefined>(undefined);

  protected readonly periodAfter = periodAfter;
  protected readonly platform = signal<InstallPlatform>("windows");
  /**
   * Whether the command and the phone settings allow vaults that are only on
   * the device: off each time the panel opens, and not saved.
   */
  protected readonly allowLocalVaults = signal(false);
  /**
   * Whether the Windows and Linux commands pin the extension to the browsers'
   * toolbar: on each time the panel opens, and not saved.
   */
  private readonly pin = signal(true);
  /**
   * Whether the Mac profile pins it: off each time the panel opens, and not
   * saved, since another profile of the MDM's may set the same policy.
   */
  private readonly macPin = signal(false);
  private readonly isMac = computed(() => this.platform() === "macos");
  /** The pin checkbox, for the computers chosen. */
  protected readonly pinned = computed(() => (this.isMac() ? this.macPin() : this.pin()));
  /** The command's options: the organization's browser setting, and the checkboxes. */
  private readonly options = computed(() => ({
    ...installOptionsFor(this.browserAutofill()),
    pin: this.pinned(),
    allowLocalVaults: this.allowLocalVaults(),
  }));
  protected readonly refused = INSTALL_COMMAND_REFUSED;
  protected readonly profileScript = MAC_PROFILE_SCRIPT;
  /** The product's name, from the brand, for the pin's checkbox. */
  protected readonly productName = this.i18nService.t("keykeeperProductName");
  /** The scripts' names, which carry the product's name, from the brand. */
  protected readonly scripts = {
    windows: this.i18nService.t("keykeeperInstallScript"),
    unix: this.i18nService.t("keykeeperInstallScriptMacLinux"),
    macProfile: this.i18nService.t("keykeeperMacProfile"),
  };

  protected readonly steps = computed(() =>
    installSteps(
      this.platform(),
      this.scripts,
      this.serverUrl(),
      this.token(),
      this.parts(),
      this.options(),
    ),
  );
  /**
   * What a phone's MDM sets for the app: this server and the command's key
   * fingerprint, and `local_vaults` while the checkbox is on.
   */
  protected readonly phones = computed(() =>
    phoneSettings(this.serverUrl(), this.parts(), this.options()),
  );
  /** The script that takes everything back, as "What people will notice" shows it. */
  protected readonly undo = computed(() =>
    this.platform() === "windows"
      ? `.\\${this.scripts.windows} -Remove`
      : `./${this.scripts.unix} --remove`,
  );
  /** Whether the command turns off the browsers' card and address autofill. */
  protected readonly autofillOff = computed(
    () => installOptionsFor(this.browserAutofill()).browserAutofillOff === true,
  );

  constructor(
    private readonly i18nService: I18nService,
    private readonly platformUtilsService: PlatformUtilsService,
    private readonly toastService: ToastService,
  ) {}

  protected togglePin() {
    const choice = this.isMac() ? this.macPin : this.pin;
    choice.set(!choice());
  }

  protected testId(name: string): string {
    return `${this.testIdPrefix()}-${name}`;
  }

  protected copySetting(setting: PhoneSetting) {
    this.platformUtilsService.copyToClipboard(setting.value);
    this.toastService.showToast({
      variant: "success",
      message: this.i18nService.t("keykeeperPhoneSettingCopied", setting.key),
    });
  }

  protected copy(text: string, which: "command" | "app") {
    this.platformUtilsService.copyToClipboard(text);
    this.toastService.showToast({
      variant: "success",
      message:
        which === "app"
          ? "Copied the app command"
          : this.platform() === "macos"
            ? "Copied the profile command"
            : "Copied the install command",
    });
  }
}
