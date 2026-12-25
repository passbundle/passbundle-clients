import { ComponentFixture, TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { mock, MockProxy } from "jest-mock-extended";

import {
  KeykeeperWayBackService,
  WAY_BACK_REMINDER,
} from "@bitwarden/angular/auth/keykeeper/way-back/way-back.service";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";

import { KeykeeperWayBackReminderComponent } from "./way-back-reminder.component";

const HARBOR = { id: "harbor", name: "Harbor Print Co" };

describe("KeykeeperWayBackReminderComponent", () => {
  let api: MockProxy<ApiService>;
  let fixture: ComponentFixture<KeykeeperWayBackReminderComponent>;

  const el = () => fixture.nativeElement as HTMLElement;
  const reminder = () => el().querySelector('[data-testid="way-back-reminder"]');
  const said = () => reminder()?.textContent?.replace(/\s+/g, " ").trim();
  const links = () => [...el().querySelectorAll("a")].map((a) => a.getAttribute("href"));
  const button = (name: string) =>
    [...el().querySelectorAll("button")].find((b) => b.textContent?.trim() === name);

  async function render(answer: unknown, organizationId?: string) {
    api = mock<ApiService>();
    if (answer instanceof Error) {
      api.send.mockRejectedValue(answer);
    } else {
      api.send.mockResolvedValue(answer);
    }
    await TestBed.configureTestingModule({
      imports: [KeykeeperWayBackReminderComponent],
      providers: [
        KeykeeperWayBackService,
        provideRouter([]),
        { provide: ApiService, useValue: api },
        { provide: I18nService, useValue: { t: (key: string) => key } },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(KeykeeperWayBackReminderComponent);
    if (organizationId != null) {
      fixture.componentRef.setInput("organizationId", organizationId);
    }
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  it("says nobody could reset it, with where to make a recovery code", async () => {
    await render({ known: true, none: true, remind: true, onlyOwnerOf: [] });

    expect(api.send).toHaveBeenCalledWith("GET", "/keykeeper/way-back", null, true, true);
    expect(said()).toContain(WAY_BACK_REMINDER.nobody);
    expect(links()).toEqual(["/settings/security/getting-back-in"]);
    expect(button(WAY_BACK_REMINDER.addOwner)).toBeUndefined();
  });

  it("tells a business's only owner that its account recovery doesn't cover them", async () => {
    await render({ known: true, none: true, remind: true, onlyOwnerOf: [HARBOR] });

    expect(said()).toContain(
      "You're the only owner of Harbor Print Co, and its account recovery covers everyone but you. An admin can't reset an owner's master password.",
    );
    expect(links()).toEqual([
      "/settings/security/getting-back-in",
      "/organizations/harbor/members",
    ]);
  });

  it("on Members, shows only for that organization's only owner, and adds an owner there", async () => {
    await render({ known: true, none: true, remind: true, onlyOwnerOf: [HARBOR] }, "harbor");
    const added = jest.fn();
    fixture.componentInstance.addOwner.subscribe(added);
    button(WAY_BACK_REMINDER.addOwner)!.click();
    expect(added).toHaveBeenCalled();

    TestBed.resetTestingModule();
    await render({ known: true, none: true, remind: true, onlyOwnerOf: [HARBOR] }, "another");
    expect(reminder()).toBeNull();
  });

  it.each([
    ["with a way back", { known: true, none: false, remind: false, onlyOwnerOf: [HARBOR] }],
    ["after No thanks", { known: true, none: true, remind: false, onlyOwnerOf: [HARBOR] }],
    ["for a session that hasn't proved who it is", { known: false, none: false, remind: false }],
    ["with a server that can't say", new Error("no answer")],
    ["with an older server", {}],
  ])("shows nothing %s", async (_, answer) => {
    await render(answer);
    expect(reminder()).toBeNull();
  });

  it("goes away on No thanks, which the server keeps", async () => {
    await render({ known: true, none: true, remind: true, onlyOwnerOf: [] });
    button(WAY_BACK_REMINDER.noThanks)!.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(reminder()).toBeNull();
    expect(api.send).toHaveBeenLastCalledWith(
      "POST",
      "/keykeeper/way-back/dismiss",
      null,
      true,
      true,
    );
  });
});
