import { mock } from "jest-mock-extended";

import { VaultMessages } from "@bitwarden/common/vault/enums/vault-messages.enum";
import {
  HAND_OFF,
  HAND_OFF_ANSWER,
  RESULTS,
  RESULTS_ANSWER,
  SIGN_IN_CHECK_HAND_OFF,
  SIGN_IN_CHECK_HAND_OFF_ANSWER,
} from "@bitwarden/common/vault/keykeeper/password-change-hand-off";

import {
  PASSWORD_CHANGE_HAND_OFF,
  PASSWORD_CHANGE_RESULTS,
} from "../keykeeper/password-change/password-change-messages";
import { SIGN_IN_CHECK_HAND_OFF_BG } from "../keykeeper/sign-in-check/sign-in-check-messages";
import { postWindowMessage, sendMockExtensionMessage } from "../spec/testing-utils";
import { EventSecurity } from "../utils/event-security";

describe("ContentMessageHandler", () => {
  const sendMessageSpy = jest.spyOn(chrome.runtime, "sendMessage");
  let portOnDisconnectAddListenerCallback: CallableFunction;
  chrome.runtime.connect = jest.fn(() =>
    mock<chrome.runtime.Port>({
      onDisconnect: {
        addListener: jest.fn((callback) => {
          portOnDisconnectAddListenerCallback = callback;
        }),
        removeListener: jest.fn(),
      },
    }),
  );

  beforeEach(() => {
    jest.spyOn(EventSecurity, "isEventTrusted").mockReturnValue(true);
    // FIXME: Remove when updating file. Eslint update
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require("./content-message-handler");
  });

  afterEach(() => {
    jest.resetModules();
    jest.clearAllMocks();
  });

  describe("handled web vault extension response", () => {
    it("sends a message 'hasBWInstalled'", () => {
      const mockPostMessage = jest.fn();
      window.postMessage = mockPostMessage;

      postWindowMessage({ command: VaultMessages.checkBwInstalled });

      expect(mockPostMessage).toHaveBeenCalledWith({
        command: VaultMessages.HasBwInstalled,
      });
    });
  });

  describe("handled window messages", () => {
    it("ignores messages from other sources", () => {
      postWindowMessage({ command: "authResult" }, "https://localhost/", null);

      expect(sendMessageSpy).not.toHaveBeenCalled();
    });

    it("ignores messages without a command", () => {
      postWindowMessage({});

      expect(sendMessageSpy).not.toHaveBeenCalled();
    });

    it("sends an authResult message", () => {
      postWindowMessage(
        { command: "authResult", lastpass: true, code: "code", state: "state" },
        "https://localhost/",
        window,
      );

      expect(sendMessageSpy).toHaveBeenCalledWith({
        command: "authResult",
        code: "code",
        state: "state",
        lastpass: true,
        referrer: "localhost",
      });
    });

    it("sends a webAuthnResult message", () => {
      postWindowMessage(
        { command: "webAuthnResult", data: "data", remember: true },
        "https://localhost/",
        window,
      );

      expect(sendMessageSpy).toHaveBeenCalledWith({
        command: "webAuthnResult",
        data: "data",
        remember: true,
        referrer: "localhost",
      });
    });

    it("sends a duoResult message", () => {
      const mockCode = "mockCode";
      const command = "duoResult";

      postWindowMessage({ command: command, code: mockCode }, "https://localhost/", window);

      expect(sendMessageSpy).toHaveBeenCalledWith({
        command: command,
        code: mockCode,
        referrer: "localhost",
      });
    });
  });

  describe("Keykeeper: a password change handed over from the web vault", () => {
    const vault = "https://vault.example.test";
    let posted: jest.Mock;
    /** The background's answer to whatever the page script sends it. */
    const answerWith = (response: unknown) =>
      (sendMessageSpy as unknown as jest.Mock).mockImplementation(
        (_message: unknown, callback: (response: unknown) => void) => callback(response),
      );

    beforeEach(() => {
      posted = jest.fn();
      window.postMessage = posted;
    });

    afterEach(() => {
      (sendMessageSpy as unknown as jest.Mock).mockReset();
    });

    it("carries a hand-off to the background and posts back only its answer, with the request's id", () => {
      answerWith({ result: { handedOver: true } });
      postWindowMessage(
        {
          command: HAND_OFF,
          requestId: "req-1",
          cipherId: "c1",
          list: "offboarding",
          ids: ["c1", "c2"],
          password: "never passed on",
        },
        vault,
        window,
      );

      expect(sendMessageSpy).toHaveBeenCalledWith(
        {
          command: PASSWORD_CHANGE_HAND_OFF,
          request: { requestId: "req-1", cipherId: "c1", list: "offboarding", ids: ["c1", "c2"] },
        },
        expect.any(Function),
      );
      expect(posted).toHaveBeenCalledWith({
        command: HAND_OFF_ANSWER,
        requestId: "req-1",
        answer: { handedOver: true },
      });
    });

    it("carries a question about results the same way", () => {
      answerWith({ result: { results: { c1: "changed" } } });
      postWindowMessage({ command: RESULTS, requestId: "req-2", ids: ["c1"] }, vault, window);

      expect(sendMessageSpy).toHaveBeenCalledWith(
        {
          command: PASSWORD_CHANGE_RESULTS,
          request: { requestId: "req-2", cipherId: undefined, list: undefined, ids: ["c1"] },
        },
        expect.any(Function),
      );
      expect(posted).toHaveBeenCalledWith({
        command: RESULTS_ANSWER,
        requestId: "req-2",
        answer: { results: { c1: "changed" } },
      });
    });

    it("answers with nothing when the background doesn't answer", () => {
      answerWith(undefined);
      postWindowMessage(
        { command: HAND_OFF, requestId: "req-3", cipherId: "c1", list: "weak", ids: ["c1"] },
        vault,
        window,
      );

      expect(posted).toHaveBeenCalledWith({
        command: HAND_OFF_ANSWER,
        requestId: "req-3",
        answer: null,
      });
    });

    it("carries nothing that starts a batch of password changes: only the extension's own pages start one", () => {
      for (const command of [
        "keykeeperPasswordChangeBatchStart",
        "keykeeper.passwordChangeBatchStart",
        "keykeeperPasswordChangeStart",
      ]) {
        postWindowMessage({ command, requestId: "req-9", ids: ["c1"], verified: true }, vault, window);
      }

      expect(sendMessageSpy).not.toHaveBeenCalled();
      expect(posted).not.toHaveBeenCalled();
    });

    it("carries the web vault's hand-off for Check sign-in the same way", () => {
      answerWith({ result: { handedOver: true } });
      postWindowMessage(
        { command: SIGN_IN_CHECK_HAND_OFF, requestId: "req-5", cipherId: "c1" },
        vault,
        window,
      );

      expect(sendMessageSpy).toHaveBeenCalledWith(
        {
          command: SIGN_IN_CHECK_HAND_OFF_BG,
          request: { requestId: "req-5", cipherId: "c1", list: undefined, ids: undefined },
        },
        expect.any(Function),
      );
      expect(posted).toHaveBeenCalledWith({
        command: SIGN_IN_CHECK_HAND_OFF_ANSWER,
        requestId: "req-5",
        answer: { handedOver: true },
      });
    });

    it("drops a request without a clean request id", () => {
      for (const requestId of [undefined, 42, "<script>", "x".repeat(65)]) {
        postWindowMessage(
          { command: HAND_OFF, requestId, cipherId: "c1", list: "weak", ids: ["c1"] },
          vault,
          window,
        );
      }

      expect(sendMessageSpy).not.toHaveBeenCalled();
      expect(posted).not.toHaveBeenCalled();
    });
  });

  describe("handled extension messages", () => {
    it("ignores the message to the extension background if it is not present in the forwardCommands list", () => {
      sendMockExtensionMessage({ command: "someOtherCommand" });

      expect(sendMessageSpy).not.toHaveBeenCalled();
    });

    it("forwards the message to the extension background if it is present in the forwardCommands list", () => {
      const forwardCommands = ["bgUnlockPopoutOpened", "addedCipher"];

      forwardCommands.forEach((command) => {
        sendMockExtensionMessage({ command });

        expect(sendMessageSpy).toHaveBeenCalledWith({ command });
      });

      expect(sendMessageSpy).toHaveBeenCalledTimes(forwardCommands.length);
    });

    it("does not relay the locked vault retry commands", () => {
      // Both carry a `commandToRetry` that names the tab receiving the retried autofill.
      // Relaying them makes that payload authorable by anything that can reach this script,
      // so the background publishes and consumes them intraprocess instead.
      ["addToLockedVaultPendingNotifications", "unlockCompleted"].forEach((command) => {
        sendMockExtensionMessage({ command });
      });

      expect(sendMessageSpy).not.toHaveBeenCalled();
    });
  });

  describe("extension disconnect action", () => {
    it("removes the window message listener and the extension message listener", () => {
      const removeEventListenerSpy = jest.spyOn(window, "removeEventListener");

      portOnDisconnectAddListenerCallback(mock<chrome.runtime.Port>());

      expect(removeEventListenerSpy).toHaveBeenCalledTimes(1);
      expect(removeEventListenerSpy).toHaveBeenCalledWith("message", expect.any(Function));
      expect(chrome.runtime.onMessage.removeListener).toHaveBeenCalledTimes(1);
      expect(chrome.runtime.onMessage.removeListener).toHaveBeenCalledWith(expect.any(Function));
    });
  });
});
