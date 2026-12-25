import { ComponentFixture, TestBed } from "@angular/core/testing";
import { Router } from "@angular/router";
import { of } from "rxjs";

import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";

import {
  BrowserAutofillState,
  emptyState,
  STATE_KEY,
} from "../../autofill/keykeeper/browser-autofill-switches";

import {
  KeykeeperBrowserAutofillNoticeComponent,
  namesInWords,
  noticeFor,
} from "./browser-autofill-notice.component";

const acme = { id: "acme", name: "Acme Dental" };
const lake = { id: "lake", name: "Lakeside Clinic" };

describe("what the popup says about the browser's card and address autofill", () => {
  it("names the organizations that turned them off here, once, only where the extension took them", () => {
    const state = {
      ...emptyState(),
      off: true,
      orgs: [acme, lake],
      taken: { cards: true, addresses: true },
    };
    expect(noticeFor(state, "ana").note).toEqual(["Acme Dental", "Lakeside Clinic"]);
    expect(noticeFor({ ...state, seen: ["acme"] }, "ana").note).toEqual(["Lakeside Clinic"]);
    // A policy holds them (nothing taken), or Firefox, where there are no switches: no note.
    expect(noticeFor({ ...state, taken: { cards: false, addresses: false } }, "ana").note).toEqual(
      [],
    );
    expect(noticeFor({ ...state, off: false }, "ana").note).toEqual([]);
  });

  it("offers to bring them in to the accounts whose organization asks, until Done", () => {
    const state = { ...emptyState(), off: true, orgs: [acme], offerTo: ["ana"] };
    expect(noticeFor(state, "ana").offer).toBe(true);
    expect(noticeFor(state, "bo").offer).toBe(false);
    expect(noticeFor(state, null).offer).toBe(false);
    expect(noticeFor({ ...state, offered: ["ana"] }, "ana").offer).toBe(false);
  });

  it("lists names in words", () => {
    expect(namesInWords(["Acme Dental"])).toBe("Acme Dental");
    expect(namesInWords(["Acme Dental", "Lakeside Clinic"])).toBe(
      "Acme Dental and Lakeside Clinic",
    );
    expect(namesInWords(["A", "B", "C"])).toBe("A, B, and C");
  });

  describe("over the vault's list", () => {
    let fixture: ComponentFixture<KeykeeperBrowserAutofillNoticeComponent>;
    let kept: BrowserAutofillState;
    let read: jest.SpyInstance;

    const asked = {
      ...emptyState(),
      off: true,
      orgs: [acme],
      taken: { cards: true, addresses: true },
      offerTo: ["ana"],
    };
    const said = () => fixture.nativeElement.textContent.replace(/\s+/g, " ").trim();
    const buttons = () =>
      [...fixture.nativeElement.querySelectorAll("button")].map((b) => b.textContent.trim());

    async function show(what: "note" | "offer", browser: "Chrome" | "Edge" = "Chrome") {
      await TestBed.configureTestingModule({
        imports: [KeykeeperBrowserAutofillNoticeComponent],
        providers: [
          { provide: AccountService, useValue: { activeAccount$: of({ id: "ana" }) } },
          { provide: Router, useValue: { navigate: jest.fn() } },
          {
            provide: PlatformUtilsService,
            useValue: { isEdge: () => browser === "Edge", isFirefox: () => false },
          },
          { provide: I18nService, useValue: { t: () => "PassBundle" } },
        ],
      }).compileComponents();
      fixture = TestBed.createComponent(KeykeeperBrowserAutofillNoticeComponent);
      fixture.componentRef.setInput("what", what);
      // The notices after it wait for its answer (vault.component's noticeTurn).
      expect(fixture.componentInstance.showing()).toBeNull();
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
    }

    async function click(name: string) {
      [...fixture.nativeElement.querySelectorAll("button")]
        .find((b) => b.textContent.trim() === name)
        .click();
      await fixture.whenStable();
      fixture.detectChanges();
    }

    beforeEach(() => {
      kept = asked;
      read = jest
        .spyOn(chrome.storage.local, "get")
        .mockImplementation(async () => ({ [STATE_KEY]: kept }));
      jest.spyOn(chrome.storage.local, "set").mockImplementation(async (items) => {
        kept = (items as Record<string, BrowserAutofillState>)[STATE_KEY];
      });
    });
    afterEach(() => jest.restoreAllMocks());

    it("says what the organization did, alone, until Got it, which leaves the offer as it is", async () => {
      await show("note");
      expect(fixture.componentInstance.showing()).toBe(true);
      expect(said()).toContain("Acme Dental turned off Chrome's own card and address autofill");
      expect(buttons()).toEqual(["Got it"]);

      await click("Got it");
      expect(fixture.componentInstance.showing()).toBe(false);
      expect(said()).toBe("");
      expect([kept.seen, kept.offered]).toEqual([["acme"], []]);
    });

    it("offers to bring them in, alone, until Done", async () => {
      await show("offer");
      expect(fixture.componentInstance.showing()).toBe(true);
      expect(said()).toContain(
        "Chrome doesn't export the ones it saved, so open its lists and add each one here.",
      );
      expect(buttons()).toEqual([
        "Saved cards",
        "Saved addresses",
        "New card",
        "New identity",
        "Done",
      ]);

      await click("Done");
      expect(fixture.componentInstance.showing()).toBe(false);
      expect(said()).toBe("");
      expect([kept.seen, kept.offered]).toEqual([[], ["ana"]]);
    });

    it("says where they are in a browser whose own pages it can't open", async () => {
      await show("offer", "Edge");
      expect(said()).toContain(
        "Edge doesn't export the ones it saved, so open them in its settings and add each one here.",
      );
      expect(buttons()).toEqual(["New card", "New identity", "Done"]);
    });

    it.each(["note", "offer"] as const)(
      "has no %s for someone whose organization did nothing",
      async (what) => {
        kept = emptyState();
        await show(what);
        expect(fixture.componentInstance.showing()).toBe(false);
        expect(said()).toBe("");
      },
    );

    it("doesn't hold up the notices after it when what it reads can't be read", async () => {
      read.mockRejectedValue(new Error("no storage"));
      await show("note");
      expect(fixture.componentInstance.showing()).toBe(false);
    });
  });
});
