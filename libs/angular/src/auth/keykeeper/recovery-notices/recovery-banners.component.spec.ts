import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";

import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { UserId } from "@bitwarden/common/types/guid";

import { KeykeeperRecoveryBannersComponent } from "./recovery-banners.component";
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
});
