import { webcrypto } from "node:crypto";

import { mock, MockProxy } from "jest-mock-extended";
import { of } from "rxjs";

import { Account, AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { AppIdService } from "@bitwarden/common/platform/abstractions/app-id.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import {
  HybridKeyPair,
  HybridPurpose,
  fromBase64Strict,
  wrapHybrid,
} from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import { EncryptService, EncString, SymmetricCryptoKey } from "@bitwarden/legacy-crypto";
import { UserId } from "@bitwarden/user-core";

import { BrowserApi } from "../platform/browser/browser-api";

import * as vector from "./native-messaging-v2.vectors.json";
import { NativeMessagingBackground } from "./nativeMessaging.background";

// Mock BrowserApi
jest.mock("../platform/browser/browser-api");

describe("NativeMessagingBackground", () => {
  let sut: NativeMessagingBackground;
  let encryptService: MockProxy<EncryptService>;
  let appIdService: MockProxy<AppIdService>;
  let platformUtilsService: MockProxy<PlatformUtilsService>;
  let logService: MockProxy<LogService>;
  let accountService: MockProxy<AccountService>;

  const mockAppId = "test-app-id";
  const mockUserId = "test-user-id" as UserId;
  const mockAccount: Account = {
    id: mockUserId,
    email: "test@example.com",
    name: "Test User",
    emailVerified: true,
    creationDate: new Date(),
  };

  const mockSharedSecret = new SymmetricCryptoKey(new Uint8Array(64));
  const mockSecureChannel = {
    userId: mockUserId,
    sharedSecret: mockSharedSecret,
  };

  function expectDisconnectedState() {
    expect(sut.connected).toBe(false);
    expect((sut as any).connecting).toBe(false);
    expect((sut as any).secureChannel).toBeUndefined();
  }

  function setCallback(id: number, rejecter: jest.Mock) {
    (sut as any).callbacks.set(id, { resolver: jest.fn(), rejecter });
  }

  beforeEach(() => {
    encryptService = mock<EncryptService>();
    appIdService = mock<AppIdService>();
    platformUtilsService = mock<PlatformUtilsService>();
    logService = mock<LogService>();
    accountService = mock<AccountService>();

    appIdService.getAppId.mockResolvedValue(mockAppId);
    accountService.activeAccount$ = of(mockAccount);
    platformUtilsService.isSafari.mockReturnValue(false);

    (BrowserApi.permissionsGranted as jest.Mock).mockResolvedValue(true);
    (BrowserApi.connectNative as jest.Mock).mockReturnValue({
      onMessage: {
        addListener: jest.fn(),
      },
      onDisconnect: {
        addListener: jest.fn(),
      },
      postMessage: jest.fn(),
      disconnect: jest.fn(),
    });

    sut = new NativeMessagingBackground(
      encryptService,
      appIdService,
      platformUtilsService,
      logService,
      accountService,
    );
    // The constructor starts a reconnection loop; stop it so tests can drive connect() explicitly.
    sut.stopConnecting();
  });

  describe("constructor", () => {
    it("creates instance with expected values", () => {
      expect(sut).toBeDefined();
      expect(sut.connected).toBe(false);
      expect((sut as any).connecting).toBe(false);
    });
  });

  describe("connect", () => {
    it("does not connect if native messaging permission is missing", async () => {
      (BrowserApi.permissionsGranted as jest.Mock).mockResolvedValue(false);

      await sut.connect();

      expect(BrowserApi.connectNative).not.toHaveBeenCalled();
      expect(sut.connected).toBe(false);
    });

    it("connects immediately for Safari", async () => {
      platformUtilsService.isSafari.mockReturnValue(true);

      await sut.connect();

      expect(sut.connected).toBe(true);
      expect(logService.info).toHaveBeenCalledWith(
        "[Native Messaging IPC] Connection to Safari swift module established!",
      );
    });
  });

  describe("startConnecting / stopConnecting", () => {
    let connectSpy: jest.SpyInstance;

    beforeEach(() => {
      jest.useFakeTimers();
      connectSpy = jest.spyOn(sut, "connect").mockResolvedValue(undefined);
    });

    afterEach(() => {
      sut.stopConnecting();
      jest.clearAllTimers();
      jest.useRealTimers();
    });

    it("attempts to connect immediately", () => {
      sut.startConnecting();

      jest.advanceTimersByTime(0);

      expect(connectSpy).toHaveBeenCalledTimes(1);
    });

    it("starts the reconnection loop on construction", () => {
      const instance = new NativeMessagingBackground(
        encryptService,
        appIdService,
        platformUtilsService,
        logService,
        accountService,
      );
      const instanceConnectSpy = jest.spyOn(instance, "connect").mockResolvedValue(undefined);

      jest.advanceTimersByTime(0);

      expect(instanceConnectSpy).toHaveBeenCalledTimes(1);

      instance.stopConnecting();
    });

    it("retries every 10 seconds while not connected", () => {
      sut.startConnecting();

      jest.advanceTimersByTime(0);
      jest.advanceTimersByTime(10_000);
      jest.advanceTimersByTime(10_000);

      expect(connectSpy).toHaveBeenCalledTimes(3);
    });

    it("does not attempt to connect while already connected", () => {
      sut.connected = true;

      sut.startConnecting();
      jest.advanceTimersByTime(20_000);

      expect(connectSpy).not.toHaveBeenCalled();
    });

    it("does not attempt to connect while a connection is already in progress", () => {
      (sut as any).connecting = true;

      sut.startConnecting();
      jest.advanceTimersByTime(20_000);

      expect(connectSpy).not.toHaveBeenCalled();
    });

    it("is a no-op when the reconnection loop is already running", () => {
      sut.startConnecting();
      sut.startConnecting();

      jest.advanceTimersByTime(0);

      expect(connectSpy).toHaveBeenCalledTimes(1);
    });

    it("swallows connection errors so the loop keeps retrying", () => {
      connectSpy.mockRejectedValue(new Error("startDesktop"));

      sut.startConnecting();

      expect(() => jest.advanceTimersByTime(20_000)).not.toThrow();
      expect(connectSpy).toHaveBeenCalledTimes(3);
    });

    it("stops attempting to connect after stopConnecting", () => {
      sut.startConnecting();
      jest.advanceTimersByTime(0);

      sut.stopConnecting();
      jest.advanceTimersByTime(30_000);

      expect(connectSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe("port listeners", () => {
    let connectPromise: Promise<void>;
    let messageListener: (msg: unknown) => Promise<void>;
    let disconnectListener: (p: any) => void;
    let mockPort: {
      onMessage: { addListener: jest.Mock };
      onDisconnect: { addListener: jest.Mock };
      postMessage: jest.Mock;
      disconnect: jest.Mock;
    };

    beforeEach(async () => {
      mockPort = {
        onMessage: {
          addListener: jest.fn((fn) => {
            messageListener = fn;
          }),
        },
        onDisconnect: {
          addListener: jest.fn((fn) => {
            disconnectListener = fn;
          }),
        },
        postMessage: jest.fn(),
        disconnect: jest.fn(),
      };
      (BrowserApi.connectNative as jest.Mock).mockReturnValue(mockPort);
      platformUtilsService.isSafari.mockReturnValue(false);

      connectPromise = sut.connect() as Promise<void>;
    });

    afterEach(() => {
      (chrome.runtime as any).lastError = undefined;
      (BrowserApi as any).isWebExtensionsApi = undefined;
    });

    describe("port.onMessage listener", () => {
      describe("'connected' command", () => {
        it("sets expected internal state values", async () => {
          await messageListener({ command: "connected" });

          expect(sut.connected).toBe(true);
          expect((sut as any).connecting).toBe(false);
          expect(logService.info).toHaveBeenCalledWith(
            "[Native Messaging IPC] Connection to Bitwarden Desktop app established!",
          );
        });
      });

      describe("Keykeeper hybrid setup", () => {
        const userId = vector.setup.userId;
        const command = { command: "getBiometricsStatusForUser", userId };
        const session = fromBase64Strict(vector.sessionKey)!;
        let key: HybridKeyPair;

        beforeEach(async () => {
          await messageListener({ command: "connected" });
          // jsdom does not provide crypto.subtle.
          jest.spyOn(globalThis, "crypto", "get").mockReturnValue(webcrypto as Crypto);
          key = await HybridKeyPair.fromSeed(fromBase64Strict(vector.seed)!);
          jest.spyOn(HybridKeyPair, "generate").mockResolvedValue(key);
        });

        afterEach(() => {
          jest.restoreAllMocks();
        });

        /** The setups sent so far, in order. */
        function setups(): Array<{ publicKey: string; userId: string; messageId: number }> {
          return mockPort.postMessage.mock.calls
            .map(([outer]) => outer.message)
            .filter((message) => message?.command === "setupEncryption");
        }

        /** Waits, briefly, until `done`. */
        async function until(done: () => boolean) {
          for (let waited = 0; !done(); waited += 10) {
            if (waited > 5000) {
              throw new Error("waited too long");
            }
            await new Promise((resolve) => setTimeout(resolve, 10));
          }
        }

        /** The agent's answer to the last setup sent, naming it as the agent does. */
        function reply(sharedSecret?: string, messageId = setups().at(-1)?.messageId) {
          return messageListener({
            command: "setupEncryption",
            appId: mockAppId,
            messageId,
            sharedSecret,
          });
        }

        it("sends the extension key once and opens the agent's fixed reply for both commands", async () => {
          const first = sut.encryptMessage(command);
          const second = sut.encryptMessage(command);
          await Promise.resolve();
          expect(mockPort.postMessage).toHaveBeenCalledTimes(1);
          expect(mockPort.postMessage).toHaveBeenCalledWith({
            appId: mockAppId,
            message: { ...vector.setup, timestamp: expect.any(Number) },
          });
          await reply(vector.sharedSecret);
          await Promise.all([first, second]);
          expect(encryptService.encryptString).toHaveBeenCalledTimes(2);
          expect(encryptService.encryptString).toHaveBeenCalledWith(
            JSON.stringify(command),
            new SymmetricCryptoKey(session),
          );
        });

        it("starts a new session on an account change and refuses the old user's wrap", async () => {
          const first = sut.encryptMessage(command);
          await Promise.resolve();
          await reply(vector.sharedSecret);
          await first;
          const next = sut.encryptMessage({ ...command, userId: mockUserId });
          await Promise.resolve();
          expect(mockPort.postMessage).toHaveBeenCalledTimes(2);
          await reply(vector.sharedSecret);
          await expect(next).rejects.toThrow();
          expect(encryptService.encryptString).toHaveBeenCalledTimes(1);
        });

        it("refuses a valid wrap of the wrong purpose", async () => {
          const other = await wrapHybrid(
            key.publicKey,
            HybridPurpose.OrganizationKey,
            [userId],
            session,
          );
          const result = sut.encryptMessage(command);
          await Promise.resolve();
          await reply(other);
          await expect(result).rejects.toThrow();
          expect(encryptService.encryptString).not.toHaveBeenCalled();
        });

        it.each([undefined, "A".repeat(342) + "=="])(
          "refuses missing or RSA-sized replies, then retries (%#)",
          async (wrapped) => {
            const result = sut.encryptMessage(command);
            await Promise.resolve();
            await reply(wrapped);
            await expect(result).rejects.toThrow();
            expect(encryptService.encryptString).not.toHaveBeenCalled();
            const retry = sut.encryptMessage(command);
            await Promise.resolve();
            await reply(vector.sharedSecret);
            await retry;
            expect(HybridKeyPair.generate).toHaveBeenCalledTimes(2);
          },
        );

        it("sends the active user's first command under a fresh session", async () => {
          jest.mocked(HybridKeyPair.generate).mockRestore();
          const posted = new Promise<{ publicKey: string; userId: string }>((resolve) => {
            mockPort.postMessage.mockImplementationOnce(({ message }) => resolve(message));
          });
          const sending = sut.send({ command: command.command });
          const setup = await posted;
          expect(setup.userId).toBe(mockUserId);
          expect(setup.publicKey).not.toBe(vector.setup.publicKey);
          const wrapped = await wrapHybrid(
            fromBase64Strict(setup.publicKey)!,
            HybridPurpose.AgentSession,
            [mockUserId],
            session,
          );
          await reply(wrapped);
          await sending;
          expect(encryptService.encryptString).toHaveBeenCalledWith(
            expect.stringContaining(mockUserId),
            new SymmetricCryptoKey(session),
          );
        });

        it("requires a user before sending a setup", async () => {
          await expect(sut.encryptMessage({ command: command.command })).rejects.toThrow();
          expect(mockPort.postMessage).not.toHaveBeenCalled();
        });

        it("drops an unanswered setup after ten seconds", async () => {
          jest.useFakeTimers();
          try {
            const result = sut.encryptMessage(command);
            await Promise.resolve();
            jest.advanceTimersByTime(10_000);
            await expect(result).rejects.toThrow();
            expect((sut as any).secureChannel).toBeUndefined();
          } finally {
            jest.useRealTimers();
          }
        });

        it("ends pending setup on disconnect", async () => {
          const result = sut.encryptMessage(command);
          await Promise.resolve();
          disconnectListener({});
          await expect(result).rejects.toThrow();
          expectDisconnectedState();
        });

        it("ignores a superseded setup's answer when the account changed while waiting", async () => {
          jest.mocked(HybridKeyPair.generate).mockRestore();
          const first = sut.encryptMessage(command);
          await until(() => setups().length === 1);
          // The account changes before the agent answers the first setup.
          const second = sut.encryptMessage({ ...command, userId: mockUserId });
          await expect(first).rejects.toThrow();
          await until(() => setups().length === 2);
          const [one, two] = setups();
          expect(two.messageId).not.toBe(one.messageId);
          const wrapTo = (setup: { publicKey: string; userId: string }) =>
            wrapHybrid(
              fromBase64Strict(setup.publicKey)!,
              HybridPurpose.AgentSession,
              [setup.userId],
              session,
            );
          // The agent answers both, in order.
          await reply(await wrapTo(one), one.messageId);
          await reply(await wrapTo(two), two.messageId);
          await second;
          expect(encryptService.encryptString).toHaveBeenCalledTimes(1);
          expect(encryptService.encryptString).toHaveBeenCalledWith(
            expect.stringContaining(mockUserId),
            new SymmetricCryptoKey(session),
          );
        });

        it("fails at once when the agent turns the setup down", async () => {
          jest.useFakeTimers();
          try {
            const result = sut.encryptMessage(command);
            await Promise.resolve();
            await messageListener({
              command: "setupEncryption",
              appId: mockAppId,
              messageId: setups()[0].messageId,
              refused: true,
            });
            await expect(result).rejects.toThrow();
            expect((sut as any).secureChannel).toBeUndefined();
          } finally {
            jest.useRealTimers();
          }
        });

        it("ends a pending setup at once on invalidateEncryption", async () => {
          jest.useFakeTimers();
          try {
            const result = sut.encryptMessage(command);
            await Promise.resolve();
            await messageListener({ command: "invalidateEncryption", appId: mockAppId });
            await expect(result).rejects.toThrow();
            expectDisconnectedState();
          } finally {
            jest.useRealTimers();
          }
        });

        it("removes a key at logout when nobody is active any more, then ends that channel", async () => {
          accountService.activeAccount$ = of(null);
          const removing = sut.callCommand({
            command: "keykeeper.biometric.remove",
            forUserId: userId,
          } as any);
          await until(() => setups().length > 0);
          expect(setups()).toEqual([expect.objectContaining({ userId })]);
          await reply(vector.sharedSecret);
          await until(() => encryptService.encryptString.mock.calls.length > 0);
          const [sent, sessionKey] = encryptService.encryptString.mock.calls[0];
          expect(JSON.parse(sent as string)).toMatchObject({
            command: "keykeeper.biometric.remove",
            forUserId: userId,
            userId,
          });
          expect(sessionKey).toEqual(new SymmetricCryptoKey(session));
          // The agent's answer: the channel for that account goes.
          const messageId = JSON.parse(sent as string).messageId;
          encryptService.decryptString.mockResolvedValue(
            JSON.stringify({
              command: "keykeeper.biometric.remove",
              messageId,
              response: true,
              timestamp: Date.now(),
            }),
          );
          await messageListener({
            appId: mockAppId,
            messageId,
            message: { encryptedString: "2.a|b|c", encryptionType: 2 },
          });
          await expect(removing).resolves.toMatchObject({ response: true });
          await Promise.resolve();
          expect((sut as any).secureChannel).toBeUndefined();
        });

        it("checks the computer's status in the clear while signed out, and takes only its own answer", async () => {
          accountService.activeAccount$ = of(null);
          const checking = sut.callCommand({ command: "getBiometricsStatus" });
          await new Promise((resolve) => setTimeout(resolve, 0));
          expect(setups()).toHaveLength(0);
          expect(encryptService.encryptString).not.toHaveBeenCalled();
          const [[outer]] = mockPort.postMessage.mock.calls;
          expect(outer).toEqual({
            appId: mockAppId,
            message: expect.objectContaining({ command: "getBiometricsStatus" }),
          });
          const messageId = outer.message.messageId;
          // An answer in the clear to anything else is ignored.
          await messageListener({
            appId: mockAppId,
            messageId: messageId + 1,
            message: {
              command: "getBiometricsStatus",
              messageId: messageId + 1,
              response: 0,
              timestamp: Date.now(),
            },
          });
          await messageListener({
            appId: mockAppId,
            messageId,
            message: {
              command: "getBiometricsStatus",
              messageId,
              response: 2,
              userKeyB64: "not taken",
              timestamp: Date.now(),
            },
          });
          await expect(checking).resolves.toEqual({
            command: "getBiometricsStatus",
            messageId,
            response: 2,
            timestamp: expect.any(Number),
          });
        });

        it("never sends anything else in the clear while signed out", async () => {
          accountService.activeAccount$ = of(null);
          const unlocking = sut.callCommand({ command: "unlockWithBiometricsForUser" });
          await expect(unlocking).rejects.toBe("errorConnecting");
          expect(mockPort.postMessage).not.toHaveBeenCalled();
        });
      });

      describe("'disconnected' command", () => {
        it("logs disconnection info message", async () => {
          await messageListener({ command: "disconnected" });

          expect(logService.info).toHaveBeenCalledWith(
            "[Native Messaging IPC] Disconnected from Bitwarden Desktop app.",
          );
        });

        it("rejects with Error('startDesktop') when still connecting", async () => {
          await messageListener({ command: "disconnected" });

          await expect(connectPromise).rejects.toThrow("startDesktop");
        });

        it("does not reject connect() Promise with startDesktop when not connecting", async () => {
          (sut as any).connecting = false;

          await messageListener({ command: "disconnected" });

          const result = await Promise.race([
            connectPromise.then(
              () => "resolved",
              (e: Error) => `rejected:${e.message}`,
            ),
            Promise.resolve("pending"),
          ]);

          expect(result).toBe("pending");
        });

        it("calls disconnect() to clean up internal state", async () => {
          const disconnectSpy = jest.spyOn(sut as any, "disconnect");

          await messageListener({ command: "disconnected" });

          expect(disconnectSpy).toHaveBeenCalled();
          expectDisconnectedState();
          expect(mockPort.disconnect).toHaveBeenCalled();
        });

        it("rejects all pending callbacks with 'disconnected' and clears internal callbacks", async () => {
          const rejecter1 = jest.fn();
          const rejecter2 = jest.fn();
          setCallback(1, rejecter1);
          setCallback(2, rejecter2);

          await messageListener({ command: "disconnected" });

          expect(rejecter1).toHaveBeenCalledWith("disconnected");
          expect(rejecter2).toHaveBeenCalledWith("disconnected");
          expect((sut as any).callbacks.size).toBe(0);
        });

        it("clears callbacks even when none are pending", async () => {
          const clearSpy = jest.spyOn((sut as any).callbacks, "clear");

          await messageListener({ command: "disconnected" });

          expect(clearSpy).toHaveBeenCalled();
          expect((sut as any).callbacks.size).toBe(0);
        });
      });

      describe("'invalidateEncryption' command", () => {
        it("ignores message with non-matching appId", async () => {
          const disconnectSpy = jest.spyOn(sut as any, "disconnect");

          await messageListener({ command: "invalidateEncryption", appId: "other-app-id" });

          expect(logService.warning).not.toHaveBeenCalled();
          expect(disconnectSpy).not.toHaveBeenCalled();
        });

        it("logs warning when appId matches", async () => {
          await messageListener({ command: "invalidateEncryption", appId: mockAppId });

          expect(logService.warning).toHaveBeenCalledWith(
            "[Native Messaging IPC] Secure channel encountered an error; disconnecting and wiping keys...",
          );
        });

        it("calls disconnect() to clean up internal state", async () => {
          const disconnectSpy = jest.spyOn(sut as any, "disconnect");

          await messageListener({ command: "invalidateEncryption", appId: mockAppId });

          expect(disconnectSpy).toHaveBeenCalled();
          expectDisconnectedState();
          expect(mockPort.disconnect).toHaveBeenCalled();
        });

        it("rejects the matching callback with invalidateEncryption error", async () => {
          const rejecter = jest.fn();
          setCallback(1, rejecter);

          await messageListener({
            command: "invalidateEncryption",
            appId: mockAppId,
            messageId: 1,
          });

          expect(rejecter).toHaveBeenCalledWith({ message: "invalidateEncryption" });
        });

        it("does not reject a callback with a non-matching messageId", async () => {
          const rejecter = jest.fn();
          setCallback(2, rejecter);

          await messageListener({
            command: "invalidateEncryption",
            appId: mockAppId,
            messageId: 1,
          });

          expect(rejecter).not.toHaveBeenCalled();
        });

        it("does not reject any callback when messageId is absent", async () => {
          const rejecter = jest.fn();
          setCallback(1, rejecter);

          await messageListener({ command: "invalidateEncryption", appId: mockAppId });

          expect(rejecter).not.toHaveBeenCalled();
        });
      });
    });

    describe("port.onDisconnect listener", () => {
      beforeEach(() => {
        (BrowserApi as any).isWebExtensionsApi = true;
      });

      it("reads error message from listener on WebExtensions API", async () => {
        disconnectListener({ error: { message: "webext error" } });

        expect(logService.error).toHaveBeenCalledWith(
          "NativeMessaging port disconnected because of error: webext error",
        );
      });

      it("reads error message from chrome runtime on Chrome API", async () => {
        (BrowserApi as any).isWebExtensionsApi = false;
        (chrome.runtime as any).lastError = { message: "chrome error" };

        disconnectListener({});

        expect(logService.error).toHaveBeenCalledWith(
          "NativeMessaging port disconnected because of error: chrome error",
        );
      });

      it("clears secureChannel, connected, and connecting", async () => {
        (sut as any).connected = true;
        (sut as any).connecting = true;
        (sut as any).secureChannel = mockSecureChannel;

        disconnectListener({ error: { message: "error" } });

        expectDisconnectedState();
      });

      it("rejects with 'desktopIntegrationDisabled' when error is present", async () => {
        disconnectListener({ error: { message: "some error" } });

        await expect(connectPromise).rejects.toThrow("desktopIntegrationDisabled");
      });

      it("rejects with 'desktopIntegrationDisabled' even when no explicit error is present", async () => {
        disconnectListener({ error: { message: undefined } });

        await expect(connectPromise).rejects.toThrow("desktopIntegrationDisabled");
      });
    });
  });

  describe("encryptMessage", () => {
    it("encrypts message with existing shared secret", async () => {
      const mockEncryptedString = new EncString("encrypted-data");

      (sut as any).secureChannel = mockSecureChannel;

      encryptService.encryptString.mockResolvedValue(mockEncryptedString);

      const message = { command: "test", userId: mockUserId, timestamp: Date.now() };
      const result = await sut.encryptMessage(message);

      expect(encryptService.encryptString).toHaveBeenCalledWith(
        JSON.stringify(message),
        mockSharedSecret,
      );
      expect(result).toBe(mockEncryptedString);
    });
  });

  describe("send", () => {
    const message: any = { command: "test" };

    beforeEach(() => {
      platformUtilsService.isSafari.mockReturnValue(true);
      jest.spyOn(sut as any, "connect").mockResolvedValue(undefined);
      jest.spyOn(sut as any, "postMessage").mockImplementation(() => {});
    });

    it("connects before sending if not already connected", async () => {
      sut.connected = false;

      await sut.send(message);

      expect((sut as any).connect).toHaveBeenCalled();
      expect((sut as any).postMessage).toHaveBeenCalledWith(message);
    });

    it("adds user ID and timestamp to message", async () => {
      (sut as any).connected = true;

      await sut.send(message);

      expect(message.userId).toBe(mockUserId);
      expect(message.timestamp).toBeDefined();
    });

    describe("with mock port", () => {
      let mockPort: {
        postMessage: jest.Mock;
        disconnect: jest.Mock;
      };
      const mockEncString = new EncString("2.testIv|testData|testMac");

      beforeEach(() => {
        // Restore the postMessage spy set up in the outer beforeEach so the real implementation runs
        jest.restoreAllMocks();

        mockPort = {
          postMessage: jest.fn(),
          disconnect: jest.fn(),
        };
        (sut as any).port = mockPort;
        (sut as any).connected = true;
        (sut as any).appId = mockAppId;
      });

      describe("non-Safari path", () => {
        beforeEach(() => {
          platformUtilsService.isSafari.mockReturnValue(false);
          (sut as any).secureChannel = mockSecureChannel;
          encryptService.encryptString.mockResolvedValue(mockEncString);
        });

        it("calls port.postMessage with expected msg", async () => {
          await sut.send({ command: "test" });

          const postedMsg = mockPort.postMessage.mock.calls[0][0];
          expect(postedMsg.message).toEqual({
            encryptedString: mockEncString.encryptedString,
            encryptionType: mockEncString.encryptionType,
            data: mockEncString.data,
            iv: mockEncString.iv,
            mac: mockEncString.mac,
          });
          expect(postedMsg.appId).toBe(mockAppId);
        });

        it("handles error when port.postMessage throws", async () => {
          mockPort.postMessage.mockImplementation(() => {
            throw new Error("port disconnected");
          });

          await expect(sut.send({ command: "test" })).resolves.toBeUndefined();

          expect(logService.info).toHaveBeenCalledWith(
            "[Native Messaging IPC] Disconnected from Bitwarden Desktop app because of the native port disconnecting.",
          );
          expectDisconnectedState();
          expect(mockPort.disconnect).toHaveBeenCalled();
        });
      });

      describe("Safari path", () => {
        beforeEach(() => {
          platformUtilsService.isSafari.mockReturnValue(true);
        });

        it("calls port.postMessage with the plain message object (no EncString)", async () => {
          const safariMessage: any = { command: "test" };
          await sut.send(safariMessage);

          expect(mockPort.postMessage).toHaveBeenCalledTimes(1);
          expect(mockPort.postMessage.mock.calls[0][0]).not.toHaveProperty("appId");
          expect(mockPort.postMessage.mock.calls[0][0].command).toBe("test");
        });
      });
    });
  });
});
