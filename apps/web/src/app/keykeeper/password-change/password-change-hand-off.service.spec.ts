import { TestBed } from "@angular/core/testing";
import { mock, MockProxy } from "jest-mock-extended";

import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import {
  HAND_OFF,
  HAND_OFF_ANSWER,
  RESULTS,
  RESULTS_ANSWER,
} from "@bitwarden/common/vault/keykeeper/password-change-hand-off";
import { ToastService } from "@bitwarden/components";

import {
  HAND_OFF_WAIT_MS,
  KeykeeperPasswordChangeHandOffService,
  RESULTS_EVERY_MS,
} from "./password-change-hand-off.service";

type Posted = { command: string; requestId: string; [key: string]: unknown };

describe("KeykeeperPasswordChangeHandOffService", () => {
  let service: KeykeeperPasswordChangeHandOffService;
  let toastService: MockProxy<ToastService>;
  let posted: Posted[];
  /** The extension's page script, as the web vault sees it: what it posts back, if anything. */
  let extension: (message: Posted) => object | undefined;
  /** Where the answer comes from, when it isn't this page. */
  let from: MessageEventInit;
  const origin = window.location.origin;

  const answerTo = (message: Posted, answer: unknown) => ({
    command: message.command === HAND_OFF ? HAND_OFF_ANSWER : RESULTS_ANSWER,
    requestId: message.requestId,
    answer,
  });

  beforeEach(() => {
    jest.useFakeTimers();
    posted = [];
    from = {};
    extension = (message) => answerTo(message, { handedOver: true });
    jest.spyOn(window, "postMessage").mockImplementation((message: Posted) => {
      posted.push(message);
      const reply = extension(message);
      if (reply !== undefined) {
        window.dispatchEvent(
          new MessageEvent("message", { data: reply, source: window, origin, ...from }),
        );
      }
    });
    toastService = mock<ToastService>();
    TestBed.configureTestingModule({
      providers: [
        KeykeeperPasswordChangeHandOffService,
        { provide: I18nService, useValue: { t: (key: string) => key } },
        { provide: ToastService, useValue: toastService },
      ],
    });
    service = TestBed.inject(KeykeeperPasswordChangeHandOffService);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it("hands over the login's id, its list, and the list's ids: nothing else from an item", async () => {
    expect(await service.handOff("c1", "offboarding", ["c1", "c2"])).toBe(true);

    expect(posted).toHaveLength(1);
    expect(Object.keys(posted[0]).sort()).toEqual([
      "cipherId",
      "command",
      "ids",
      "list",
      "requestId",
    ]);
    expect(posted[0]).toMatchObject({
      command: HAND_OFF,
      cipherId: "c1",
      list: "offboarding",
      ids: ["c1", "c2"],
    });
    expect(posted[0].requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(toastService.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ variant: "success", message: "keykeeperChangeOnSiteHandedOver" }),
    );
  });

  it("says why the extension didn't take it", async () => {
    const words = {
      locked: "keykeeperChangeOnSiteLocked",
      otherAccount: "keykeeperChangeOnSiteOtherAccount",
      notAllowed: "keykeeperChangeOnSiteNotAllowed",
      running: "keykeeperChangeOnSiteRunning",
    };
    for (const [reason, message] of Object.entries(words)) {
      extension = (m) => answerTo(m, { handedOver: false, reason });
      expect(await service.handOff("c1", "weak", ["c1"])).toBe(false);
      expect(toastService.showToast).toHaveBeenLastCalledWith(
        expect.objectContaining({ variant: "error", message }),
      );
    }
  });

  it("says the extension didn't answer when nothing does within 5 seconds", async () => {
    extension = () => undefined;
    const handedOver = service.handOff("c1", "exposed", ["c1"]);
    await jest.advanceTimersByTimeAsync(HAND_OFF_WAIT_MS - 1);
    expect(toastService.showToast).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(await handedOver).toBe(false);
    expect(toastService.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ variant: "error", message: "keykeeperChangeOnSiteNoAnswer" }),
    );
  });

  it("takes only the answer to its own request, and an answer that reads cleanly", async () => {
    extension = (m) => ({ ...answerTo(m, { handedOver: true }), requestId: "someone-else" });
    const handedOver = service.handOff("c1", "reused", ["c1"]);
    await jest.advanceTimersByTimeAsync(HAND_OFF_WAIT_MS);
    expect(await handedOver).toBe(false);

    extension = (m) => answerTo(m, { handedOver: "sure" });
    expect(await service.handOff("c1", "reused", ["c1"])).toBe(false);
    expect(toastService.showToast).toHaveBeenLastCalledWith(
      expect.objectContaining({ message: "keykeeperChangeOnSiteNoAnswer" }),
    );
  });

  it("takes an answer posted in this page only, not from another window or origin", async () => {
    const frame = document.body.appendChild(document.createElement("iframe"));
    for (const elsewhere of [
      { source: frame.contentWindow },
      { source: null },
      { origin: "https://shop.example.test" },
    ]) {
      from = elsewhere;
      const handedOver = service.handOff("c1", "weak", ["c1"]);
      await jest.advanceTimersByTimeAsync(HAND_OFF_WAIT_MS);
      expect(await handedOver).toBe(false);
    }
    frame.remove();

    from = {};
    expect(await service.handOff("c1", "weak", ["c1"])).toBe(true);
  });

  it("asks how the logins on screen went only after a hand-off, every few seconds, while they're shown", async () => {
    extension = (m) =>
      answerTo(
        m,
        m.command === HAND_OFF ? { handedOver: true } : { results: { c1: "changed", c9: "bogus" } },
      );
    const asked = () => posted.filter((m) => m.command === RESULTS);

    const unwatchOne = service.watch("c1");
    const unwatchTwo = service.watch("c2");
    await jest.advanceTimersByTimeAsync(RESULTS_EVERY_MS * 2);
    expect(asked()).toHaveLength(0);

    await service.handOff("c1", "offboarding", ["c1", "c2"]);
    await jest.advanceTimersByTimeAsync(0);
    expect(asked()).toHaveLength(1);
    expect(asked()[0].ids).toEqual(["c1", "c2"]);
    expect([...service.results().entries()]).toEqual([["c1", "changed"]]);

    await jest.advanceTimersByTimeAsync(RESULTS_EVERY_MS);
    expect(asked()).toHaveLength(2);

    unwatchOne();
    await jest.advanceTimersByTimeAsync(RESULTS_EVERY_MS);
    expect(asked()).toHaveLength(3);
    expect(asked()[2].ids).toEqual(["c2"]);

    unwatchTwo();
    await jest.advanceTimersByTimeAsync(RESULTS_EVERY_MS * 3);
    expect(asked()).toHaveLength(3);
  });
});
