import { firstValueFrom, Subscription, timer } from "rxjs";

import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { AppIdService } from "@bitwarden/common/platform/abstractions/app-id.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { HybridKeyPair, HybridPurpose } from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import { EncryptService, EncString, SymmetricCryptoKey } from "@bitwarden/legacy-crypto";

import { BrowserApi } from "../platform/browser/browser-api";

const MessageValidTimeout = 10 * 1000;
const MessageNoResponseTimeout = 60 * 1000;

type Message = {
  command: string;
  messageId?: number;

  // Filled in by this service
  userId?: string;
  timestamp?: number;

  // Used for sharing secret
  publicKey?: string;
};

type OuterMessage = {
  message: Message | EncString;
  appId: string;
};

type ReceiveMessage = {
  timestamp: number;
  command: string;
  messageId: number;
  response?: any;

  // Unlock key
  keyB64?: string;
  userKeyB64?: string;
};

type ReceiveMessageOuter = {
  command: string;
  appId: string;
  messageId?: number;

  // Should only have one of these.
  message?: ReceiveMessage | EncString;
  sharedSecret?: string;
};

type Callback = {
  resolver: (value?: unknown) => void;
  rejecter: (reason?: any) => void;
};

// Keykeeper: one setup per user on this port, shared by concurrent commands.
// Only the session key needs to survive setup.
type SecureChannel = {
  userId: string;
  setup?: Promise<void>;
  reply?: (wrapped?: string) => void;
  sharedSecret?: SymmetricCryptoKey;
};

export class NativeMessagingBackground {
  private readonly CONNECTION_RETRY_INTERVAL = 10_000;

  connected = false;
  private connecting: boolean = false;
  private port?: browser.runtime.Port | chrome.runtime.Port;
  private appId?: string;

  private connectionRetrySubscription?: Subscription;

  private secureChannel?: SecureChannel;

  private messageId = 0;
  private callbacks = new Map<number, Callback>();
  constructor(
    private encryptService: EncryptService,
    private appIdService: AppIdService,
    private platformUtilsService: PlatformUtilsService,
    private logService: LogService,
    private accountService: AccountService,
  ) {
    // Always try to keep a connection to the Bitwarden Desktop app alive so that there is no wait
    // when biometrics are used. `connect` is a no-op when the native messaging permission is missing.
    this.startConnecting();
  }

  async connect() {
    if (!(await BrowserApi.permissionsGranted(["nativeMessaging"]))) {
      return;
    }
    if (this.connected || this.connecting) {
      return;
    }

    this.logService.info("[Native Messaging IPC] Connecting to Bitwarden Desktop app...");
    const appId = await this.appIdService.getAppId();
    this.appId = appId;

    return new Promise<void>((resolve, reject) => {
      this.port = BrowserApi.connectNative("com.8bit.bitwarden");

      this.connecting = true;

      const connectedCallback = () => {
        if (!this.platformUtilsService.isSafari()) {
          this.logService.info(
            "[Native Messaging IPC] Connection to Bitwarden Desktop app established!",
          );
        } else {
          this.logService.info(
            "[Native Messaging IPC] Connection to Safari swift module established!",
          );
        }
        this.connected = true;
        this.connecting = false;
        resolve();
      };

      // Safari has a bundled native component which is always available, no need to
      // check if the desktop app is running.
      if (this.platformUtilsService.isSafari()) {
        connectedCallback();
      }

      this.port.onMessage.addListener(async (messageRaw: unknown) => {
        const message = messageRaw as ReceiveMessageOuter;
        switch (message.command) {
          case "connected":
            connectedCallback();
            break;
          case "disconnected":
            this.logService.info("[Native Messaging IPC] Disconnected from Bitwarden Desktop app.");
            if (this.connecting) {
              reject(new Error("startDesktop"));
            }
            this.disconnect();
            // reject all
            for (const callback of this.callbacks.values()) {
              callback.rejecter("disconnected");
            }
            this.callbacks.clear();
            break;
          case "setupEncryption": {
            // Ignore since it belongs to another device
            if (message.appId !== appId) {
              return;
            }

            this.secureChannel?.reply?.(message.sharedSecret);
            break;
          }
          case "invalidateEncryption":
            // Ignore since it belongs to another device
            if (message.appId !== appId) {
              return;
            }
            this.logService.warning(
              "[Native Messaging IPC] Secure channel encountered an error; disconnecting and wiping keys...",
            );

            this.disconnect();

            if (message.messageId != null) {
              if (this.callbacks.has(message.messageId)) {
                this.callbacks.get(message.messageId)?.rejecter({
                  message: "invalidateEncryption",
                });
              }
            }
            return;
          case "wrongUserId":
            if (message.messageId != null) {
              if (this.callbacks.has(message.messageId)) {
                this.callbacks.get(message.messageId)?.rejecter({
                  message: "wrongUserId",
                });
              }
            }
            return;
          default:
            // Ignore since it belongs to another device
            if (!this.platformUtilsService.isSafari() && message.appId !== appId) {
              return;
            }

            if (message.message != null) {
              // FIXME: Verify that this floating promise is intentional. If it is, add an explanatory comment and ensure there is proper error handling.
              // eslint-disable-next-line @typescript-eslint/no-floating-promises
              this.onMessage(message.message);
            }
        }
      });

      this.port.onDisconnect.addListener((p: any) => {
        const error = chrome?.runtime?.lastError?.message ?? p.error?.message ?? "unknown";

        this.clearChannel();
        this.connected = false;
        this.connecting = false;

        this.logService.error("NativeMessaging port disconnected because of error: " + error);

        const reason = error != null ? "desktopIntegrationDisabled" : undefined;
        reject(new Error(reason));
      });
    });
  }

  /**
   * Starts attempting to keep a connection to the Bitwarden Desktop app alive. If a connection is
   * not established, it retries every 10 seconds. Calling this while the loop is already running is
   * a no-op.
   */
  startConnecting() {
    if (this.connectionRetrySubscription != null) {
      return;
    }

    this.connectionRetrySubscription = timer(0, this.CONNECTION_RETRY_INTERVAL).subscribe(() => {
      void this.tryConnect();
    });
  }

  private async tryConnect() {
    if (this.connected || this.connecting) {
      return;
    }

    try {
      await this.connect();
    } catch {
      // The desktop app may not be running yet; the loop will retry on the next interval.
    }
  }

  /**
   * Stops the reconnection loop started by {@link startConnecting}.
   */
  stopConnecting() {
    this.connectionRetrySubscription?.unsubscribe();
    this.connectionRetrySubscription = undefined;
  }

  async callCommand(message: Message): Promise<any> {
    const messageId = this.messageId++;

    const callback = new Promise((resolver, rejecter) => {
      this.callbacks.set(messageId, { resolver, rejecter });
    });
    message.messageId = messageId;
    try {
      await this.send(message);
    } catch (e) {
      this.logService.info(
        `[Native Messaging IPC] Error sending message of type ${message.command} to Bitwarden Desktop app. Error: ${e}`,
      );
      const callback = this.callbacks.get(messageId);
      this.callbacks.delete(messageId);
      callback?.rejecter("errorConnecting");
    }

    setTimeout(() => {
      if (this.callbacks.has(messageId)) {
        this.logService.info("[Native Messaging IPC] Message timed out and received no response");
        this.callbacks.get(messageId)!.rejecter({
          message: "timeout",
        });
        this.callbacks.delete(messageId);
      }
    }, MessageNoResponseTimeout);

    return callback;
  }

  async send(message: Message) {
    if (!this.connected) {
      await this.connect();
    }

    message.userId = (await firstValueFrom(this.accountService.activeAccount$))?.id;
    message.timestamp = Date.now();

    if (this.platformUtilsService.isSafari()) {
      this.postMessage(message as any);
    } else {
      this.postMessage({ appId: this.appId!, message: await this.encryptMessage(message) });
    }
  }

  async encryptMessage(message: Message) {
    const userId = message.userId;
    if (!userId) {
      throw new Error("The agent needs a user id");
    }
    if (this.secureChannel?.userId !== userId) {
      this.clearChannel();
      const channel: SecureChannel = { userId };
      this.secureChannel = channel;
      channel.setup = this.secureCommunication(channel);
    }

    const channel = this.secureChannel;
    await channel.setup;
    if (this.secureChannel !== channel || channel.sharedSecret == null) {
      throw new Error("The agent session ended");
    }
    return this.encryptService.encryptString(JSON.stringify(message), channel.sharedSecret);
  }

  private postMessage(message: OuterMessage, messageId?: number) {
    // Wrap in try-catch to when the port disconnected without triggering `onDisconnect`.
    try {
      const msg: any = message;
      if (message.message instanceof EncString) {
        // Alternative, backwards-compatible serialization of EncString
        msg.message = {
          encryptedString: message.message.encryptedString,
          encryptionType: message.message.encryptionType,
          data: message.message.data,
          iv: message.message.iv,
          mac: message.message.mac,
        };
      }
      this.port!.postMessage(msg);
      // FIXME: Remove when updating file. Eslint update
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
    } catch (e) {
      this.logService.info(
        "[Native Messaging IPC] Disconnected from Bitwarden Desktop app because of the native port disconnecting.",
      );

      this.disconnect();

      if (messageId != null && this.callbacks.has(messageId)) {
        this.callbacks.get(messageId)!.rejecter("invalidateEncryption");
      }
    }
  }

  private async onMessage(rawMessage: ReceiveMessage | EncString) {
    let message: ReceiveMessage;
    if (!this.platformUtilsService.isSafari()) {
      if (this.secureChannel?.sharedSecret == null) {
        return;
      }
      message = JSON.parse(
        await this.encryptService.decryptString(
          rawMessage as EncString,
          this.secureChannel.sharedSecret,
        ),
      );
    } else {
      message = rawMessage as ReceiveMessage;
    }

    if (Math.abs(message.timestamp - Date.now()) > MessageValidTimeout) {
      this.logService.info("[Native Messaging IPC] Received an old native message, ignoring...");
      return;
    }

    const messageId = message.messageId;

    if (this.callbacks.has(messageId)) {
      const callback = this.callbacks!.get(messageId)!;
      this.callbacks.delete(messageId);
      callback.resolver(message);
    } else {
      this.logService.info("[Native Messaging IPC] Received message without a callback", message);
    }
  }

  // Keykeeper: a fresh hybrid recipient for this setup only. Open the reply
  // for the very same user even if the active account changes while we wait.
  private async secureCommunication(channel: SecureChannel) {
    try {
      const key = await HybridKeyPair.generate();
      if (this.secureChannel !== channel || !this.connected) {
        throw new Error("The agent disconnected");
      }
      const wrapped = await new Promise<string>((resolve, reject) => {
        const timeout = setTimeout(() => channel.reply?.(), MessageValidTimeout);
        channel.reply = (value) => {
          clearTimeout(timeout);
          channel.reply = undefined;
          if (value == null) {
            reject(new Error("No session key from the agent"));
          } else {
            resolve(value);
          }
        };
        this.postMessage({
          appId: this.appId!,
          message: {
            command: "setupEncryption",
            publicKey: key.publicKeyBase64(),
            userId: channel.userId,
            messageId: this.messageId++,
            timestamp: Date.now(),
          },
        });
      });
      const bytes = await key.open(wrapped, HybridPurpose.AgentSession, [channel.userId]);
      if (this.secureChannel === channel) {
        channel.sharedSecret = new SymmetricCryptoKey(bytes);
        this.logService.info("[Native Messaging IPC] Secure channel established");
      }
    } catch (error) {
      if (this.secureChannel === channel) {
        this.clearChannel();
      }
      throw error;
    }
  }

  private clearChannel() {
    this.secureChannel?.reply?.();
    this.secureChannel = undefined;
  }

  private disconnect() {
    // Clear state immediately in case the disconnect callback fails.
    this.clearChannel();
    this.connected = false;
    this.connecting = false;
    this.port?.disconnect();
  }
}
