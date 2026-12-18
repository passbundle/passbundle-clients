import { inject, Injectable, signal } from "@angular/core";

import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { Utils } from "@bitwarden/common/platform/misc/utils";
import {
  HAND_OFF,
  HAND_OFF_ANSWER,
  HandOffList,
  HandOffRefusal,
  MAX_LIST,
  readHandOffAnswer,
  readResults,
  RESULTS,
  RESULTS_ANSWER,
  WalkResult,
} from "@bitwarden/common/vault/keykeeper/password-change-hand-off";
import { ToastService } from "@bitwarden/components";

/** How long a hand-off waits for the extension: its background may be waking up. */
export const HAND_OFF_WAIT_MS = 5_000;
/** How long a question about results waits. */
export const RESULTS_WAIT_MS = 2_000;
/** How often the lists ask how their logins went, once one was handed over. */
export const RESULTS_EVERY_MS = 2_000;

/** Why it wasn't handed over, in words. */
export const HAND_OFF_REFUSAL_WORDS: Readonly<Record<HandOffRefusal | "noAnswer", string>> = {
  noAnswer: "keykeeperChangeOnSiteNoAnswer",
  locked: "keykeeperChangeOnSiteLocked",
  otherAccount: "keykeeperChangeOnSiteOtherAccount",
  notAllowed: "keykeeperChangeOnSiteNotAllowed",
  running: "keykeeperChangeOnSiteRunning",
};

/**
 * Keykeeper: the web vault's half of "Change on the site" (DESIGN.md,
 * "Assisted password change", "From the web vault, a list at a time"). The
 * web vault can't change a password on a site; the browser extension in this
 * browser can. This hands it a login with the list it's on, as page messages
 * the extension's page script carries to its background: item ids and the
 * list's name, never anything else from an item. The extension starts
 * nothing: it opens its own list page, where the person presses Change
 * password. When the extension doesn't answer, or can't take it, the person
 * is told why. Once a login was handed over, the lists on screen ask the
 * extension every few seconds how their logins went.
 */
@Injectable({ providedIn: "root" })
export class KeykeeperPasswordChangeHandOffService {
  private readonly i18nService = inject(I18nService);
  private readonly toastService = inject(ToastService);

  /** How each login went, by id, as the extension last said. */
  readonly results = signal<ReadonlyMap<string, WalkResult>>(new Map());

  /** The rows on screen, each by a handle of its own: their ids are what's asked about. */
  private readonly watched = new Map<symbol, string>();
  private handedOver = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private asking = false;

  /**
   * Hands a login, and the logins of the list it's on in the order shown, to
   * the extension. Says why not when it can't. Answers whether it did.
   */
  async handOff(cipherId: string, list: HandOffList, ids: string[]): Promise<boolean> {
    const answer = readHandOffAnswer(
      await this.ask(
        HAND_OFF,
        HAND_OFF_ANSWER,
        { cipherId, list, ids: ids.slice(0, MAX_LIST) },
        HAND_OFF_WAIT_MS,
      ),
    );
    if (answer?.handedOver) {
      this.handedOver = true;
      this.toastService.showToast({
        variant: "success",
        message: this.i18nService.t("keykeeperChangeOnSiteHandedOver"),
      });
      this.poll();
      return true;
    }
    // Narrowed by its own field: a refusal names why; no answer is "didn't answer".
    const reason: HandOffRefusal | "noAnswer" =
      answer != null && answer.handedOver === false ? answer.reason : "noAnswer";
    this.toastService.showToast({
      variant: "error",
      message: this.i18nService.t(HAND_OFF_REFUSAL_WORDS[reason]),
    });
    return false;
  }

  /** A row on screen: its login is asked about while it's shown. Call what this answers when it goes. */
  watch(cipherId: string): () => void {
    const handle = Symbol(cipherId);
    this.watched.set(handle, cipherId);
    this.poll();
    return () => {
      this.watched.delete(handle);
      if (this.watched.size === 0) {
        this.stopPolling();
      }
    };
  }

  /** Asks the extension how the logins on screen went. */
  async refresh(): Promise<void> {
    const ids = [...new Set(this.watched.values())].slice(0, MAX_LIST);
    if (ids.length === 0 || this.asking) {
      return;
    }
    this.asking = true;
    try {
      const answer = await this.ask(RESULTS, RESULTS_ANSWER, { ids }, RESULTS_WAIT_MS);
      if (answer != null) {
        this.results.set(readResults(answer));
      }
    } finally {
      this.asking = false;
    }
  }

  /** Asks every few seconds, from the first hand-off on, while rows are shown. */
  private poll() {
    if (this.timer != null || !this.handedOver || this.watched.size === 0) {
      return;
    }
    this.timer = setInterval(() => void this.refresh(), RESULTS_EVERY_MS);
    void this.refresh();
  }

  private stopPolling() {
    if (this.timer != null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /**
   * Posts a message for the extension's page script, and waits for the
   * answer with the same random request id: null when none comes in time.
   */
  /** Asks the extension, as a hand-off does: for "Check sign-in", too. */
  askExtension(command: string, answerCommand: string, body: object, waitMs: number) {
    return this.ask(command, answerCommand, body, waitMs);
  }

  private ask(command: string, answerCommand: string, body: object, waitMs: number) {
    const requestId = Utils.newGuid();
    return new Promise<unknown>((resolve) => {
      const finish = (answer: unknown) => {
        window.removeEventListener("message", onMessage);
        clearTimeout(timer);
        resolve(answer);
      };
      const onMessage = (event: MessageEvent) => {
        const data = event.data as { command?: unknown; requestId?: unknown; answer?: unknown };
        if (data?.command === answerCommand && data.requestId === requestId) {
          finish(data.answer ?? null);
        }
      };
      const timer = setTimeout(() => finish(null), waitMs);
      window.addEventListener("message", onMessage);
      window.postMessage({ command, requestId, ...body }, window.location.origin);
    });
  }
}
