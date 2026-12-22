import { Message, MessageTypes } from "./message";

const SENDER = "bitwarden-webauthn";

/**
 * Keykeeper: the one window message between the page script and the content script, at
 * document_start, which hands the content script the page script's end of a private
 * MessageChannel. Everything after goes over that channel, so the page never sees PassBundle's
 * passkey messages (DESIGN.md, "What a web page learns from the extension").
 */
export const KEYKEEPER_CHANNEL_HANDSHAKE = "keykeeperWebauthnChannel";

type PostMessageFunction = (message: MessageWithMetadata, remotePort: MessagePort) => void;

export type Channel = {
  addEventListener: (listener: (message: MessageEvent<MessageWithMetadata>) => void) => void;
  removeEventListener: (listener: (message: MessageEvent<MessageWithMetadata>) => void) => void;
  postMessage: PostMessageFunction;
  /** Keykeeper: false while there's no one to send to yet (the content script before the handshake). */
  connected?: () => boolean;
};

export type Metadata = { SENDER: typeof SENDER; senderId: string };
export type MessageWithMetadata = Message & Metadata;
type Handler = (
  message: MessageWithMetadata,
  abortController?: AbortController,
) => void | Promise<Message | undefined>;

/**
 * A class that handles communication between the page and content script. It converts
 * the browser's broadcasting API into a request/response API with support for seamlessly
 * handling aborts and exceptions across separate execution contexts.
 */
export class Messenger {
  private messageEventListener:
    ((event: MessageEvent<MessageWithMetadata>) => void | Promise<void>) | null = null;
  private onDestroy = new EventTarget();

  /**
   * Creates a messenger between the page script and the content script. Every request creates its
   * own `MessageChannel` for its answer and its abort.
   *
   * Keykeeper: upstream sent every request over `window.postMessage`, which the page hears too.
   * Now the page script makes one private MessageChannel and hands one end to the content script
   * in a single window message at document_start, which the content script stops before any of
   * the page's listeners (registered later) can see it; every request after goes over that
   * channel (KEYKEEPER_CHANNEL_HANDSHAKE).
   *
   * @param window the window object to use for communication
   * @param side which end this is: the page script's (it starts the channel) or the content
   * script's (it takes the first channel handed to it)
   * @returns a `Messenger` instance
   */
  static forDOMCommunication(window: Window, side: "page" | "content" = "page") {
    return side === "content"
      ? Messenger.keykeeperContentEnd(window)
      : Messenger.keykeeperPageEnd(window);
  }

  /** Keykeeper: the page script's end: it makes the channel and hands the other end over. */
  private static keykeeperPageEnd(window: Window) {
    const windowOrigin = window.location.origin;
    const { port1, port2 } = new MessageChannel();
    window.postMessage({ SENDER, type: KEYKEEPER_CHANNEL_HANDSHAKE }, windowOrigin, [port2]);

    return new Messenger({
      postMessage: (message, port) => port1.postMessage(message, [port]),
      addEventListener: (listener) => {
        port1.addEventListener("message", listener);
        port1.start();
      },
      removeEventListener: (listener) => port1.removeEventListener("message", listener),
    });
  }

  /**
   * Keykeeper: the content script's end. It listens before the page's own scripts run, takes the
   * first channel handed to it, and stops every handshake from reaching the page's listeners.
   */
  private static keykeeperContentEnd(window: Window) {
    const windowOrigin = window.location.origin;
    let port: MessagePort | null = null;
    const listeners = new Set<(message: MessageEvent<MessageWithMetadata>) => void>();
    const onHandshake = (event: MessageEvent) => {
      if (
        event.source !== window ||
        event.origin !== windowOrigin ||
        event.data?.SENDER !== SENDER ||
        event.data?.type !== KEYKEEPER_CHANNEL_HANDSHAKE
      ) {
        return;
      }
      event.stopImmediatePropagation();
      const handed = event.ports?.[0];
      if (port != null || handed == null) {
        return;
      }
      port = handed;
      for (const listener of listeners) {
        port.addEventListener("message", listener);
      }
      port.start();
    };
    window.addEventListener("message", onHandshake, { capture: true });

    return new Messenger({
      postMessage: (message, replyPort) => port?.postMessage(message, [replyPort]),
      addEventListener: (listener) => {
        listeners.add(listener);
        port?.addEventListener("message", listener);
      },
      removeEventListener: (listener) => {
        listeners.delete(listener);
        port?.removeEventListener("message", listener);
        window.removeEventListener("message", onHandshake, { capture: true });
      },
      connected: () => port != null,
    });
  }

  /**
   * The handler that will be called when a message is received. The handler should return
   * a promise that resolves to the response message. If the handler throws an error, the
   * error will be sent back to the sender.
   */
  handler?: Handler;

  private messengerId = this.generateUniqueId();

  constructor(private broadcastChannel: Channel) {
    this.messageEventListener = this.createMessageEventListener();
    this.broadcastChannel.addEventListener(this.messageEventListener);
  }

  /**
   * Sends a request to the content script and returns the response.
   * AbortController signals will be forwarded to the content script.
   *
   * @param request data to send to the content script
   * @param abortSignal the abort controller that might be used to abort the request
   * @returns the response from the content script
   */
  async request(request: Message, abortSignal?: AbortSignal): Promise<Message> {
    // Keykeeper: no one to send to yet (keykeeperContentEnd).
    if (this.broadcastChannel.connected?.() === false) {
      throw new Error("Not connected");
    }
    const requestChannel = new MessageChannel();
    const { port1: localPort, port2: remotePort } = requestChannel;

    try {
      const promise = new Promise<Message>((resolve) => {
        localPort.onmessage = (event: MessageEvent<MessageWithMetadata>) => resolve(event.data);
      });

      const abortListener = () =>
        localPort.postMessage({
          metadata: { SENDER },
          type: MessageTypes.AbortRequest,
        });
      abortSignal?.addEventListener("abort", abortListener);

      this.broadcastChannel.postMessage(
        { ...request, SENDER, senderId: this.messengerId },
        remotePort,
      );
      const response = await promise;

      abortSignal?.removeEventListener("abort", abortListener);

      if (response.type === MessageTypes.ErrorResponse) {
        const error = new Error();
        Object.assign(error, JSON.parse(response.error));
        throw error;
      }

      return response;
    } finally {
      localPort.close();
    }
  }

  private createMessageEventListener() {
    return async (event: MessageEvent<MessageWithMetadata>) => {
      // Reject when in a sandboxed iframe with an opaque origin. window.origin can be null/undefined or the
      // literal string "null" (truthy), so we check both to avoid accepting messages from that context.
      if (!window.origin || String(window.origin).toLowerCase() === "null") {
        return;
      }
      if (!event.isTrusted) {
        return;
      }

      const windowOrigin = window.location.origin;
      // Keykeeper: a message on the private channel has no origin ("").
      if ((event.origin !== "" && event.origin !== windowOrigin) || !this.handler) {
        return;
      }

      const message = event.data;
      const port = event.ports?.[0];
      if (message?.SENDER !== SENDER || message.senderId == this.messengerId || port == null) {
        return;
      }

      const abortController = new AbortController();
      port.onmessage = (event: MessageEvent<MessageWithMetadata>) => {
        if (event.data.type === MessageTypes.AbortRequest) {
          abortController.abort();
        }
      };

      const onDestroyListener = () => abortController.abort();
      this.onDestroy.addEventListener("destroy", onDestroyListener);

      try {
        const handlerResponse = await this.handler(message, abortController);
        port.postMessage({ ...handlerResponse, SENDER });
      } catch (error) {
        port.postMessage({
          SENDER,
          type: MessageTypes.ErrorResponse,
          error: JSON.stringify(error, Object.getOwnPropertyNames(error)),
        });
      } finally {
        this.onDestroy.removeEventListener("destroy", onDestroyListener);
        port.close();
      }
    };
  }

  /**
   * Cleans up the messenger by removing the message event listener
   */
  async destroy() {
    this.onDestroy.dispatchEvent(new Event("destroy"));

    if (this.messageEventListener) {
      // Keykeeper: with no one connected there's no one to tell (keykeeperContentEnd).
      await this.sendDisconnectCommand().catch((): void => undefined);
      this.broadcastChannel.removeEventListener(this.messageEventListener);
      this.messageEventListener = null;
    }
  }

  private async sendDisconnectCommand() {
    await this.request({ type: MessageTypes.DisconnectRequest });
  }

  private generateUniqueId() {
    return Date.now().toString(36) + Math.random().toString(36).substring(2);
  }
}
