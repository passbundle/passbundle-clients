import { ComponentFixture, TestBed } from "@angular/core/testing";
import { of } from "rxjs";

import { WAY_BACK_REMINDER } from "@bitwarden/angular/auth/keykeeper/way-back/way-back.service";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { EnvironmentService } from "@bitwarden/common/platform/abstractions/environment.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";

import { BrowserApi } from "../../platform/browser/browser-api";

import { KeykeeperWayBackReminderComponent } from "./way-back-reminder.component";

describe("the popup's reminder for someone with no way back in", () => {
  let fixture: ComponentFixture<KeykeeperWayBackReminderComponent>;
  let send: jest.Mock;
  let opened: jest.SpyInstance;

  const reminder = () =>
    (fixture.nativeElement as HTMLElement).querySelector('[data-testid="way-back-reminder"]');
  const said = () => reminder()?.textContent?.replace(/\s+/g, " ").trim();
  const buttons = () =>
    [...(reminder()?.querySelectorAll("button") ?? [])].map((b) => b.textContent?.trim());

  async function show(answer: unknown) {
    send = jest.fn(async (method: string) => {
      if (answer instanceof Error) {
        throw answer;
      }
      return method === "GET" ? answer : null;
    });
    await TestBed.configureTestingModule({
      imports: [KeykeeperWayBackReminderComponent],
      providers: [
        { provide: ApiService, useValue: { send } },
        {
          provide: EnvironmentService,
          useValue: { environment$: of({ getWebVaultUrl: () => "https://vault.example.test/" }) },
        },
        { provide: I18nService, useValue: { t: (key: string) => key } },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(KeykeeperWayBackReminderComponent);
    expect(fixture.componentInstance.showing()).toBeNull();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function click(name: string) {
    [...reminder()!.querySelectorAll("button")]
      .find((b) => b.textContent?.trim() === name)!
      .click();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  beforeEach(() => {
    opened = jest.spyOn(BrowserApi, "createNewTab").mockResolvedValue(undefined as any);
  });
  afterEach(() => jest.restoreAllMocks());

  it("says nobody could reset it, and opens the web vault to make a recovery code", async () => {
    await show({ known: true, none: true, remind: true, onlyOwnerOf: [] });

    expect(send).toHaveBeenCalledWith("GET", "/keykeeper/way-back", null, true, true);
    expect(said()).toContain(WAY_BACK_REMINDER.nobody);
    expect(buttons()).toEqual([WAY_BACK_REMINDER.make, WAY_BACK_REMINDER.noThanks]);

    await click(WAY_BACK_REMINDER.make);
    expect(opened).toHaveBeenCalledWith(
      "https://vault.example.test/#/settings/security/getting-back-in",
    );
  });

  it("names the business to its only owner, and opens its Members page to add a second", async () => {
    await show({
      known: true,
      none: true,
      remind: true,
      onlyOwnerOf: [{ id: "harbor", name: "Harbor Print Co" }],
    });

    expect(said()).toContain(
      `${WAY_BACK_REMINDER.onlyOwner("Harbor Print Co")} ${WAY_BACK_REMINDER.adminCant}`,
    );
    await click(WAY_BACK_REMINDER.addOwner);
    expect(opened).toHaveBeenCalledWith(
      "https://vault.example.test/#/organizations/harbor/members",
    );
  });

  it("goes away on No thanks, which the server keeps for every device", async () => {
    await show({ known: true, none: true, remind: true, onlyOwnerOf: [] });

    expect(fixture.componentInstance.showing()).toBe(true);
    await click(WAY_BACK_REMINDER.noThanks);

    expect(reminder()).toBeNull();
    expect(fixture.componentInstance.showing()).toBe(false);
    expect(send).toHaveBeenLastCalledWith("POST", "/keykeeper/way-back/dismiss", null, true, true);
  });

  it.each([
    ["the server says not to remind them", { known: true, none: true, remind: false }],
    ["the server can't say", { known: false }],
    ["the server can't be asked", new Error("offline")],
  ])("shows nothing when %s", async (_why, answer) => {
    await show(answer);
    expect(reminder()).toBeNull();
    expect(fixture.componentInstance.showing()).toBe(false);
  });
});
