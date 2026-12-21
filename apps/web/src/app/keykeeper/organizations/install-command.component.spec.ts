import { ComponentFixture, TestBed } from "@angular/core/testing";
import { mock, MockProxy } from "jest-mock-extended";

import { translate } from "@bitwarden/common/billing/keykeeper/plan-messages.spec-util";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { ToastService } from "@bitwarden/components";

import { KeykeeperInstallCommandComponent, ShownInstallParts } from "./install-command.component";

const TOKEN = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJ0123456";
const parts: ShownInstallParts = {
  secret: "QEFCQ0RFRkdISUpLTE1OT1BRUlNUVVZXWFlaW1xdXl8",
  fingerprint: "gpfywOP9ms6QtlYF65DLr2GSIBBe-lYsna8wlVbDQYE",
  phrase: ["alpha", "bravo"],
};

/**
 * The words people read: ours from brand/messages.en.json (a key that isn't
 * there fails), the script names brand.json gives at build time, and
 * upstream's as their keys.
 */
const keykeeperI18n = {
  t: (key: string, ...values: string[]) => {
    const built: Record<string, string> = {
      keykeeperInstallScript: "Install-PassBundle.ps1",
      keykeeperInstallScriptMacLinux: "install-passbundle.sh",
      keykeeperMacProfile: "PassBundle.mobileconfig",
      keykeeperProductName: "PassBundle",
    };
    if (key in built) {
      return built[key];
    }
    return key.startsWith("keykeeper") ? translate(key, ...values) : key;
  },
  translationLocale: "en-US",
};

describe("KeykeeperInstallCommandComponent, what a phone's MDM sets", () => {
  let fixture: ComponentFixture<KeykeeperInstallCommandComponent>;
  let platformUtils: MockProxy<PlatformUtilsService>;
  let toast: MockProxy<ToastService>;

  afterEach(() => TestBed.resetTestingModule());

  async function render(shown: ShownInstallParts | null, prefix = "msp-install") {
    platformUtils = mock<PlatformUtilsService>();
    toast = mock<ToastService>();
    await TestBed.configureTestingModule({
      imports: [KeykeeperInstallCommandComponent],
      providers: [
        { provide: I18nService, useValue: keykeeperI18n },
        { provide: PlatformUtilsService, useValue: platformUtils },
        { provide: ToastService, useValue: toast },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(KeykeeperInstallCommandComponent);
    fixture.componentRef.setInput("token", TOKEN);
    fixture.componentRef.setInput("parts", shown);
    fixture.componentRef.setInput("serverUrl", "https://vault.example.test/");
    fixture.componentRef.setInput("whose", "Acme Dental's");
    fixture.componentRef.setInput("joins", "Acme Dental");
    fixture.componentRef.setInput("testIdPrefix", prefix);
    fixture.detectChanges();
    await fixture.whenStable();
  }

  const page = () => fixture.nativeElement as HTMLElement;
  const phones = (prefix = "msp-install") =>
    page().querySelector<HTMLElement>(`[data-testid="${prefix}-phones"]`);
  /** Each setting the block shows: the key, its value, and its button. */
  const settings = (prefix = "msp-install") =>
    Array.from(page().querySelectorAll<HTMLElement>(`[data-testid="${prefix}-phone-setting"]`)).map(
      (row) => ({
        key: row.getAttribute("data-key"),
        shownKey: row.querySelector("code")?.textContent?.trim(),
        value: row.querySelector(`[data-testid="${prefix}-phone-value"]`)?.textContent?.trim(),
        button: row.querySelector("button")!,
      }),
    );

  it("shows the command's server and this organization's key fingerprint, under the keys the phone apps read", async () => {
    await render(parts);

    expect(settings().map(({ key, shownKey, value }) => ({ key, shownKey, value }))).toEqual([
      { key: "server_url", shownKey: "server_url", value: "https://vault.example.test" },
      { key: "org_key_fingerprint", shownKey: "org_key_fingerprint", value: parts.fingerprint },
    ]);
    // The same values the Windows command carries.
    const command = page().querySelector('[data-testid="msp-install-command"]')!.textContent!;
    expect(command).toContain("-ServerUrl 'https://vault.example.test'");
    expect(command).toContain(`-OrgKey '${parts.fingerprint}'`);
    // One plain line on where they go.
    expect(phones()!.textContent!.replace(/\s+/g, " ")).toContain(
      "For phones, set these in your MDM: in the app's managed configuration on Android, and in its managed app configuration on iPhone.",
    );
  });

  it("shows them whichever computers the command is for", async () => {
    await render(parts);

    for (const [platform, shown] of [
      ["Mac", "macos"],
      ["Linux", "linux"],
      ["Windows", "windows"],
    ]) {
      const choice = Array.from(page().querySelectorAll<HTMLElement>("bit-toggle")).find(
        (t) => t.textContent?.trim() === platform,
      )!;
      choice.querySelector<HTMLInputElement>("input")!.click();
      fixture.detectChanges();
      await fixture.whenStable();
      expect(
        page().querySelector('[data-testid="msp-install-command"]')!.getAttribute("data-platform"),
      ).toBe(shown);
      expect(settings().map((s) => s.value)).toEqual([
        "https://vault.example.test",
        parts.fingerprint,
      ]);
    }
  });

  it("copies each value with its own button, and says which", async () => {
    await render(parts);

    const [server, fingerprint] = settings();
    expect(server.button.textContent?.trim()).toBe("Copy");
    expect(server.button.getAttribute("aria-label")).toBe("Copy the value for server_url");
    expect(fingerprint.button.getAttribute("aria-label")).toBe(
      "Copy the value for org_key_fingerprint",
    );

    fingerprint.button.click();
    expect(platformUtils.copyToClipboard).toHaveBeenCalledWith(parts.fingerprint);
    expect(toast.showToast).toHaveBeenLastCalledWith({
      variant: "success",
      message: "Copied the value for org_key_fingerprint",
    });
    server.button.click();
    expect(platformUtils.copyToClipboard).toHaveBeenLastCalledWith("https://vault.example.test");
  });

  it("goes with the command on a company's own Joining and security page too", async () => {
    await render(parts, "org-install");

    expect(phones("org-install")).not.toBeNull();
    expect(settings("org-install").map((s) => s.value)).toEqual([
      "https://vault.example.test",
      parts.fingerprint,
    ]);
  });

  it("shows nothing for phones once the command has no key fingerprint, or one that isn't one", async () => {
    await render(parts);
    expect(phones()).not.toBeNull();

    // A command made before join secrets, which only an MSP admin can update.
    fixture.componentRef.setInput("parts", null);
    fixture.detectChanges();
    expect(phones()).toBeNull();
    expect(page().textContent).not.toContain("org_key_fingerprint");

    fixture.componentRef.setInput("parts", { ...parts, fingerprint: "not-a-fingerprint" });
    fixture.detectChanges();
    expect(phones()).toBeNull();
    expect(page().textContent).not.toContain("not-a-fingerprint");
  });
});

describe("KeykeeperInstallCommandComponent, allowing offline vaults", () => {
  let fixture: ComponentFixture<KeykeeperInstallCommandComponent>;
  let platformUtils: MockProxy<PlatformUtilsService>;

  afterEach(() => TestBed.resetTestingModule());

  async function render(prefix = "msp-install", browserAutofill?: string) {
    platformUtils = mock<PlatformUtilsService>();
    await TestBed.configureTestingModule({
      imports: [KeykeeperInstallCommandComponent],
      providers: [
        { provide: I18nService, useValue: keykeeperI18n },
        { provide: PlatformUtilsService, useValue: platformUtils },
        { provide: ToastService, useValue: mock<ToastService>() },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(KeykeeperInstallCommandComponent);
    fixture.componentRef.setInput("token", TOKEN);
    fixture.componentRef.setInput("parts", parts);
    fixture.componentRef.setInput("serverUrl", "https://vault.example.test/");
    fixture.componentRef.setInput("whose", "Acme Dental's");
    fixture.componentRef.setInput("joins", "Acme Dental");
    fixture.componentRef.setInput("testIdPrefix", prefix);
    fixture.componentRef.setInput("browserAutofill", browserAutofill);
    fixture.detectChanges();
    await fixture.whenStable();
  }

  const page = () => fixture.nativeElement as HTMLElement;
  const box = (prefix = "msp-install") =>
    page().querySelector<HTMLInputElement>(`[data-testid="${prefix}-local-vaults"]`)!;
  const command = (prefix = "msp-install") =>
    page().querySelector(`[data-testid="${prefix}-command"]`)!.textContent!;
  const phoneKeys = (prefix = "msp-install") =>
    Array.from(page().querySelectorAll(`[data-testid="${prefix}-phone-setting"]`)).map((row) => [
      row.getAttribute("data-key"),
      row.querySelector(`[data-testid="${prefix}-phone-value"]`)?.textContent?.trim(),
    ]);
  async function choose(platform: string) {
    const choice = Array.from(page().querySelectorAll<HTMLElement>("bit-toggle")).find(
      (t) => t.textContent?.trim() === platform,
    )!;
    choice.querySelector<HTMLInputElement>("input")!.click();
    fixture.detectChanges();
    await fixture.whenStable();
  }
  async function click(prefix = "msp-install") {
    box(prefix).click();
    fixture.detectChanges();
    await fixture.whenStable();
  }

  it("is a checkbox, off when the panel opens, in plain words, and every command is without the flag", async () => {
    await render();

    expect(box().type).toBe("checkbox");
    expect(box().checked).toBe(false);
    const label = box().closest("label")!.textContent!.replace(/\s+/g, " ").trim();
    expect(label).toBe("Allow offline vaults on these devices");
    expect(page().textContent).not.toMatch(/seamless/i);
    for (const platform of ["Windows", "Mac", "Linux"]) {
      await choose(platform);
      expect(command()).not.toMatch(/local/i);
    }
    expect(phoneKeys().map(([key]) => key)).toEqual(["server_url", "org_key_fingerprint"]);
  });

  it("adds the flag to the command for each kind of computer, and local_vaults on to the phone settings", async () => {
    await render();
    await click();

    expect(box().checked).toBe(true);
    await choose("Windows");
    expect(command()).toMatch(/ -OrgKey '[A-Za-z0-9_-]{43}' -AllowLocalVaults$/);
    await choose("Linux");
    expect(command()).toMatch(/ --org-key '[A-Za-z0-9_-]{43}' --allow-local-vaults$/);
    await choose("Mac");
    expect(command()).toMatch(/ --allow-local-vaults > PassBundle\.mobileconfig$/);
    expect(
      page().querySelector('[data-testid="msp-install-app-command"]')!.textContent!.trim(),
    ).toBe("./install-passbundle.sh");
    expect(phoneKeys()).toEqual([
      ["server_url", "https://vault.example.test"],
      ["org_key_fingerprint", parts.fingerprint],
      ["local_vaults", "on"],
    ]);

    // Its value copies like the others.
    const row = page().querySelector(
      '[data-testid="msp-install-phone-setting"][data-key="local_vaults"]',
    )!;
    row.querySelector("button")!.click();
    expect(platformUtils.copyToClipboard).toHaveBeenCalledWith("on");

    // Off again: gone from both.
    await click();
    expect(command()).not.toMatch(/local/i);
    expect(phoneKeys().map(([key]) => key)).toEqual(["server_url", "org_key_fingerprint"]);
  });

  it("goes after the organization's autofill options when both are on", async () => {
    await render("msp-install", "off");
    await click();

    expect(command()).toMatch(/ -DisableCardAutofill -DisableAddressAutofill -AllowLocalVaults$/);
  });

  it("is on a company's own Joining and security page too", async () => {
    await render("org-install");
    await click("org-install");

    expect(command("org-install")).toMatch(/ -AllowLocalVaults$/);
    expect(phoneKeys("org-install").map(([key]) => key)).toContain("local_vaults");
  });
});

describe("KeykeeperInstallCommandComponent, pinning the extension to the toolbar", () => {
  let fixture: ComponentFixture<KeykeeperInstallCommandComponent>;

  afterEach(() => TestBed.resetTestingModule());

  async function render(prefix = "msp-install") {
    await TestBed.configureTestingModule({
      imports: [KeykeeperInstallCommandComponent],
      providers: [
        { provide: I18nService, useValue: keykeeperI18n },
        { provide: PlatformUtilsService, useValue: mock<PlatformUtilsService>() },
        { provide: ToastService, useValue: mock<ToastService>() },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(KeykeeperInstallCommandComponent);
    fixture.componentRef.setInput("token", TOKEN);
    fixture.componentRef.setInput("parts", parts);
    fixture.componentRef.setInput("serverUrl", "https://vault.example.test/");
    fixture.componentRef.setInput("whose", "Acme Dental's");
    fixture.componentRef.setInput("joins", "Acme Dental");
    fixture.componentRef.setInput("testIdPrefix", prefix);
    fixture.detectChanges();
    await fixture.whenStable();
  }

  const page = () => fixture.nativeElement as HTMLElement;
  const box = (prefix = "msp-install") =>
    page().querySelector<HTMLInputElement>(`[data-testid="${prefix}-pin"]`)!;
  const command = (prefix = "msp-install") =>
    page().querySelector(`[data-testid="${prefix}-command"]`)!.textContent!;
  const phoneRows = () => page().querySelectorAll('[data-testid="msp-install-phone-setting"]');
  const phoneKeys = () => Array.from(phoneRows(), (row) => row.getAttribute("data-key"));
  async function choose(platform: string) {
    const choice = Array.from(page().querySelectorAll<HTMLElement>("bit-toggle")).find(
      (t) => t.textContent?.trim() === platform,
    )!;
    choice.querySelector<HTMLInputElement>("input")!.click();
    fixture.detectChanges();
    await fixture.whenStable();
  }
  async function click(target: HTMLInputElement) {
    target.click();
    fixture.detectChanges();
    await fixture.whenStable();
  }

  const text = (testId: string) =>
    page().querySelector(`[data-testid="${testId}"]`)?.textContent?.replace(/\s+/g, " ").trim();

  it("for Windows and Linux, is a checkbox ticked when the panel opens, in the product's name, and the commands are without the flag", async () => {
    await render();

    expect(box().type).toBe("checkbox");
    expect(box().checked).toBe(true);
    const label = box().closest("label")!.textContent!.replace(/\s+/g, " ").trim();
    expect(label).toBe("Pin PassBundle to the browser's toolbar");
    expect(text("msp-install-pin-help")).toBe(
      "Chrome and Edge show its icon next to the address bar, so people can see whether it's locked, and they can't hide it, except in an Edge profile signed in with a personal Microsoft account. Unticked, the command takes away a pin an earlier one set.",
    );
    expect(command()).not.toMatch(/pin/i);
    await choose("Linux");
    expect(box().checked).toBe(true);
    expect(command()).not.toMatch(/pin/i);
    expect(text("msp-install-mac-pin-note")).toBeUndefined();
  });

  it("for Windows and Linux, unticked adds their flag, one choice for both, and nothing to the phone settings", async () => {
    await render();
    await click(box());

    expect(command()).toMatch(/ -OrgKey '[A-Za-z0-9_-]{43}' -NoPin$/);
    await choose("Linux");
    expect(box().checked).toBe(false);
    expect(command()).toMatch(/ --org-key '[A-Za-z0-9_-]{43}' --no-pin$/);
    expect(phoneKeys()).toEqual(["server_url", "org_key_fingerprint"]);

    // Ticked again: gone.
    await click(box());
    expect(command()).not.toMatch(/pin/i);
    await choose("Windows");
    expect(command()).not.toMatch(/pin/i);
  });

  it("for the Mac, is a choice of its own, unticked when the panel opens, with its line, and a note above the command", async () => {
    await render();
    // Windows and Linux unpinned: the Mac's choice stays its own.
    await click(box());
    await choose("Mac");

    expect(box().checked).toBe(false);
    expect(command()).not.toMatch(/pin/i);
    expect(text("msp-install-pin-help")).toBe(
      "Only if your MDM doesn't already manage Chrome or Edge extensions; otherwise add PassBundle's pin to that profile.",
    );
    expect(text("msp-install-mac-pin-note")).toBe(
      "If your MDM already manages Chrome or Edge extensions, leave Pin unticked and add PassBundle's pin to that profile instead.",
    );
    const note = page().querySelector('[data-testid="msp-install-mac-pin-note"]')!;
    const shown = page().querySelector('[data-testid="msp-install-command"]')!;
    expect(note.compareDocumentPosition(shown) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("for the Mac, ticked adds --pin to the profile command only, and Windows keeps its own choice", async () => {
    await render();
    await choose("Mac");
    await click(box());

    expect(box().checked).toBe(true);
    expect(command()).toMatch(/ --org-key '[A-Za-z0-9_-]{43}' --pin > PassBundle\.mobileconfig$/);
    expect(
      page().querySelector('[data-testid="msp-install-app-command"]')!.textContent!.trim(),
    ).toBe("./install-passbundle.sh");
    expect(phoneKeys()).toEqual(["server_url", "org_key_fingerprint"]);
    await choose("Windows");
    expect(box().checked).toBe(true);
    expect(command()).not.toMatch(/pin/i);
  });

  it("goes before allowing offline vaults when both are chosen", async () => {
    await render();
    await click(box());
    const offline = page().querySelector<HTMLInputElement>(
      '[data-testid="msp-install-local-vaults"]',
    );
    await click(offline!);

    expect(command()).toMatch(/ -NoPin -AllowLocalVaults$/);
  });

  it("is on a company's own Joining and security page too", async () => {
    await render("org-install");
    expect(box("org-install").checked).toBe(true);
    await click(box("org-install"));

    expect(command("org-install")).toMatch(/ -NoPin$/);
  });
});

describe("KeykeeperInstallCommandComponent, what people will notice", () => {
  let fixture: ComponentFixture<KeykeeperInstallCommandComponent>;

  afterEach(() => TestBed.resetTestingModule());

  async function render(prefix = "msp-install", browserAutofill?: string) {
    await TestBed.configureTestingModule({
      imports: [KeykeeperInstallCommandComponent],
      providers: [
        { provide: I18nService, useValue: keykeeperI18n },
        { provide: PlatformUtilsService, useValue: mock<PlatformUtilsService>() },
        { provide: ToastService, useValue: mock<ToastService>() },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(KeykeeperInstallCommandComponent);
    fixture.componentRef.setInput("token", TOKEN);
    fixture.componentRef.setInput("parts", parts);
    fixture.componentRef.setInput("serverUrl", "https://vault.example.test/");
    fixture.componentRef.setInput("whose", "Acme Dental's");
    fixture.componentRef.setInput("joins", "Acme Dental");
    fixture.componentRef.setInput("testIdPrefix", prefix);
    fixture.componentRef.setInput("browserAutofill", browserAutofill);
    fixture.detectChanges();
    await fixture.whenStable();
  }

  const page = () => fixture.nativeElement as HTMLElement;
  const text = (testId: string) =>
    page().querySelector(`[data-testid="${testId}"]`)?.textContent?.replace(/\s+/g, " ").trim();
  async function choose(platform: string) {
    const choice = Array.from(page().querySelectorAll<HTMLElement>("bit-toggle")).find(
      (t) => t.textContent?.trim() === platform,
    )!;
    choice.querySelector<HTMLInputElement>("input")!.click();
    fixture.detectChanges();
    await fixture.whenStable();
  }

  it("says the same on each kind of computer about personal profiles, saved passwords, and the extension, above the command", async () => {
    await render();

    for (const platform of ["Windows", "Mac", "Linux"]) {
      await choose(platform);
      const notice = text("msp-install-notice")!;
      expect(notice).toMatch(/^What people will notice /);
      for (const said of [
        "This reaches every browser profile on the computer, personal ones too.",
        "people's own Google, Microsoft, and Mozilla accounts, and their other computers, don't change.",
        "Chrome, Edge, and Firefox stop offering to save passwords, and people can't turn that back on.",
        // Edge doesn't apply this policy to such a profile (Microsoft's policy page).
        "The exception is an Edge profile signed in with a personal Microsoft account: Edge keeps offering there.",
        "Passwords already saved aren't deleted, and Chrome and Edge still fill them.",
        "Firefox stops filling them and hides its saved-passwords page, so bring those in with the PassBundle app",
        "it goes into every Chrome and Edge profile, and people can't remove it or turn it off.",
      ]) {
        expect(notice).toContain(said);
      }
      expect(notice).toMatch(/Tell people before you run it\.$/);
      const shown = page().querySelector('[data-testid="msp-install-command"]')!;
      const block = page().querySelector('[data-testid="msp-install-notice"]')!;
      expect(block.compareDocumentPosition(shown) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      // The rollout guide isn't live yet, so nothing links to it.
      expect(block.querySelector("a")).toBeNull();
    }
  });

  it("says how to undo it with each computer's own script", async () => {
    await render();
    const after =
      "The browsers offer to save passwords again, the extension and the app go, and what people saved in PassBundle stays in their accounts.";

    expect(text("msp-install-undo")).toBe(
      `To undo all of it, run .\\Install-PassBundle.ps1 -Remove as an administrator. ${after}`,
    );
    await choose("Mac");
    expect(text("msp-install-undo")).toBe(
      `To undo all of it, remove the profile from your MDM, and run ./install-passbundle.sh --remove as root. ${after}`,
    );
    await choose("Linux");
    expect(text("msp-install-undo")).toBe(
      `To undo all of it, run ./install-passbundle.sh --remove as root. ${after}`,
    );
  });

  it("names the Firefox that the Linux script leaves alone, on Linux only", async () => {
    await render();

    expect(text("msp-install-notice")).not.toContain("Flatpak");
    await choose("Mac");
    expect(text("msp-install-notice")).not.toContain("Flatpak");
    await choose("Linux");
    expect(text("msp-install-notice")).toContain(
      "Firefox from Flatpak, or one installed with policies of its own, isn't changed either.",
    );
  });

  it("says which profiles the card and address setting reaches, only while it's off", async () => {
    await render("msp-install", "unchanged");
    expect(text("msp-install-autofill-off")).toBeUndefined();

    fixture.componentRef.setInput("browserAutofill", "off");
    fixture.detectChanges();
    expect(text("msp-install-autofill-off")).toContain(
      "in every profile on the computer, except an Edge profile signed in with a personal Microsoft account.",
    );
  });

  it("is on a company's own Joining and security page too", async () => {
    await render("org-install");

    expect(text("org-install-notice")).toContain("personal ones too");
    expect(text("org-install-undo")).toContain("-Remove");
  });
});
