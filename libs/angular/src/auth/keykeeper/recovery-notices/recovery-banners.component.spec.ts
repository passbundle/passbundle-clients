import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";

import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { UserId } from "@bitwarden/common/types/guid";

import {
  KEYKEEPER_ON_SCREEN_MS,
  KeykeeperRecoveryBannersComponent,
} from "./recovery-banners.component";
import {
  KeykeeperRecoveryBanner,
  KeykeeperRecoveryNoticesService,
} from "./recovery-notices.service";

describe("KeykeeperRecoveryBannersComponent", () => {
  it("renders dismissible banners and invokes their actions", async () => {
    const bannersSignal = signal<KeykeeperRecoveryBanner[]>([
      {
        key: "ended:r1",
        userId: "user-1" as UserId,
        kind: "finished",
        sentence: "Your account was recovered on Web vault in Firefox at 10:45 on 25 December.",
        action: "not-me",
        actionLabel: "This wasn't me",
        historyLabel: "Sign-in history",
        requestId: "r1",
        device: "Web vault in Firefox",
      },
      {
        key: "email-stopped",
        userId: "user-1" as UserId,
        kind: "email-stopped",
        sentence:
          "This server stopped sending email, so recovering a lost second step is off until it does. Your recovery code still works.",
        action: null,
        actionLabel: null,
        historyLabel: null,
        requestId: null,
        device: null,
      },
    ]);
    const dismissBanner = jest.fn();
    const actOnBanner = jest.fn().mockResolvedValue(undefined);

    await TestBed.configureTestingModule({
      imports: [KeykeeperRecoveryBannersComponent],
      providers: [
        { provide: I18nService, useValue: { t: (k: string) => k } },
        {
          provide: KeykeeperRecoveryNoticesService,
          useValue: {
            banners: bannersSignal.asReadonly(),
            showing: signal(true),
            dismissBanner,
            actOnBanner,
          },
        },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(KeykeeperRecoveryBannersComponent);
    fixture.detectChanges();

    expect(fixture.componentInstance.showing()).toBe(true);
    const el: HTMLElement = fixture.nativeElement;
    const items = el.querySelectorAll('[data-testid="keykeeper-recovery-banner"]');
    expect(items).toHaveLength(2);
    expect(items[0].textContent).toContain("Your account was recovered on Web vault in Firefox");

    const actionButton = items[0].querySelector<HTMLButtonElement>(
      '[data-testid="keykeeper-recovery-banner-action"]',
    )!;
    expect(actionButton.textContent?.trim()).toBe("This wasn't me");
    actionButton.click();
    expect(actOnBanner).toHaveBeenCalledWith(bannersSignal()[0], "action");

    // The sign-in history, beside it.
    const history = items[0].querySelector<HTMLButtonElement>(
      '[data-testid="keykeeper-recovery-banner-history"]',
    )!;
    expect(history.textContent?.trim()).toBe("Sign-in history");
    history.click();
    expect(actOnBanner).toHaveBeenLastCalledWith(bannersSignal()[0], "history");

    expect(items[1].querySelector('[data-testid="keykeeper-recovery-banner-history"]')).toBeNull();

    // Its two links are apart, as other notices' are.
    const text = (item: Element) => (item.textContent ?? "").replace(/\s+/g, " ").trim();
    expect(text(items[0])).toContain("25 December. This wasn't me · Sign-in history");
    expect(text(items[1])).not.toContain("·");

    // In the extension, one at a time: the next comes when it's closed.
    fixture.componentRef.setInput("oneAtATime", true);
    fixture.detectChanges();
    const shown = () =>
      Array.from(el.querySelectorAll('[data-testid="keykeeper-recovery-banner"]')).map((b) =>
        b.getAttribute("data-kind"),
      );
    expect(shown()).toEqual(["finished"]);
    bannersSignal.update((all) => all.slice(1));
    fixture.detectChanges();
    expect(shown()).toEqual(["email-stopped"]);
  });

  it("says a notice was seen only once it's on screen, never one still waiting for its turn", async () => {
    jest.useFakeTimers();
    const notice = (id: string) =>
      ({
        key: `ended:${id}`,
        userId: "user-1" as UserId,
        kind: "finished",
        sentence: `About ${id}`,
        requestId: id,
      }) as KeykeeperRecoveryBanner;
    const bannersSignal = signal([notice("r1"), notice("r2")]);
    const seen = jest.fn().mockResolvedValue(undefined);
    await TestBed.configureTestingModule({
      imports: [KeykeeperRecoveryBannersComponent],
      providers: [
        { provide: I18nService, useValue: { t: (k: string) => k } },
        {
          provide: KeykeeperRecoveryNoticesService,
          useValue: { banners: bannersSignal.asReadonly(), showing: signal(true), seen },
        },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(KeykeeperRecoveryBannersComponent);
    const el: HTMLElement = fixture.nativeElement;
    // Jsdom draws nothing, so this says what's in front, and that the notices have a size.
    let inFront: () => Element | null = () => null;
    document.elementFromPoint = () => inFront();
    jest
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue({ left: 0, top: 0, width: 380, height: 80 } as DOMRect);
    const visibility = jest.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    const aWhile = () => jest.advanceTimersByTime(KEYKEEPER_ON_SCREEN_MS * 3);

    try {
      fixture.componentRef.setInput("oneAtATime", true);
      fixture.detectChanges();

      // Hidden, or with a dialog or the page's spinner in front of it.
      aWhile();
      inFront = () => document.body;
      aWhile();
      // On screen, in a window that isn't.
      inFront = () => el.querySelector("bit-banner button");
      visibility.mockReturnValue("hidden");
      aWhile();
      expect(seen).not.toHaveBeenCalled();

      visibility.mockReturnValue("visible");
      aWhile();
      expect(seen).toHaveBeenCalledTimes(1);
      expect(seen).toHaveBeenLastCalledWith([expect.objectContaining({ key: "ended:r1" })]);

      // Closed: the next one has its turn.
      bannersSignal.update((all) => all.slice(1));
      fixture.detectChanges();
      aWhile();
      expect(seen).toHaveBeenCalledTimes(2);
      expect(seen).toHaveBeenLastCalledWith([expect.objectContaining({ key: "ended:r2" })]);

      // Gone with the page before anyone could see it.
      bannersSignal.set([notice("r3")]);
      fixture.detectChanges();
      fixture.destroy();
      aWhile();
      expect(seen).toHaveBeenCalledTimes(2);
    } finally {
      jest.restoreAllMocks();
      jest.useRealTimers();
      delete (document as Partial<Document>).elementFromPoint;
    }
  });
});
