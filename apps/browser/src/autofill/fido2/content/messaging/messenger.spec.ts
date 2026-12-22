import { Utils } from "@bitwarden/common/platform/misc/utils";

import { Message } from "./message";
import { Channel, KEYKEEPER_CHANNEL_HANDSHAKE, MessageWithMetadata, Messenger } from "./messenger";

describe("Messenger", () => {
  let messengerA: Messenger;
  let messengerB: Messenger;
  let handlerA: TestMessageHandler;
  let handlerB: TestMessageHandler;

  beforeEach(() => {
    // jest does not support MessageChannel
    window.MessageChannel = MockMessageChannel as any;
    Object.defineProperty(window, "location", {
      value: {
        origin: "https://bitwarden.com",
      },
      writable: true,
    });

    const channelPair = new TestChannelPair();
    messengerA = new Messenger(channelPair.channelA);
    messengerB = new Messenger(channelPair.channelB);

    handlerA = new TestMessageHandler();
    handlerB = new TestMessageHandler();
    messengerA.handler = handlerA.handler;
    messengerB.handler = handlerB.handler;
  });

  it("should deliver message to B when sending request from A", () => {
    const request = createRequest();

    void messengerA.request(request);

    const received = handlerB.receive();

    expect(received.length).toBe(1);
    expect(received[0].message).toMatchObject(request);
  });

  it("should return response from B when sending request from A", async () => {
    const request = createRequest();
    const response = createResponse();
    const requestPromise = messengerA.request(request);
    const received = handlerB.receive();
    received[0].respond(response);

    const returned = await requestPromise;

    expect(returned).toMatchObject(response);
  });

  it("should throw error from B when sending request from A that fails", async () => {
    const request = createRequest();
    const error = new Error("Test error");
    const requestPromise = messengerA.request(request);
    const received = handlerB.receive();

    received[0].reject(error);

    await expect(requestPromise).rejects.toThrow();
  });

  it("should deliver abort signal to B when requesting abort", () => {
    const abortController = new AbortController();

    void messengerA.request(createRequest(), abortController.signal);
    abortController.abort();

    const received = handlerB.receive();

    expect(received[0].abortController?.signal.aborted).toBe(true);
  });

  describe("Messenger message validation", () => {
    let listener!: (e: MessageEvent<MessageWithMetadata>) => void;

    const send = (
      overrides: Partial<Omit<MessageEvent<MessageWithMetadata>, "data">> & { data?: any } = {},
    ) => {
      const { data: dataOverrides, ...eventOverrides } = overrides;
      const port = new MessageChannel().port2;
      listener({
        isTrusted: true,
        origin: "https://bitwarden.com",
        data: {
          ...createRequest(),
          SENDER: "bitwarden-webauthn",
          senderId: "other",
          ...(dataOverrides ?? {}),
        },
        ports: [port],
        ...eventOverrides,
      } as unknown as MessageEvent<MessageWithMetadata>);
    };

    beforeEach(() => {
      const channel: Channel = {
        addEventListener: (l) => (listener = l),
        removeEventListener: () => {},
        postMessage: () => {},
      };
      messengerB = new Messenger(channel);
      messengerB.handler = handlerB.handler;
    });

    it('should return early when window.origin is "null"', () => {
      const prev = (window as any).origin;
      try {
        (window as any).origin = "null";
        send();
        expect(handlerB.receive()).toHaveLength(0);
      } finally {
        (window as any).origin = prev;
      }
    });

    it("should reject cross-origin messages", () => {
      send({ origin: "https://attacker.com" });
      expect(handlerB.receive()).toHaveLength(0);
    });

    it("should reject self messages (senderId === messengerId)", () => {
      send({ data: { senderId: (messengerB as any).messengerId } });
      expect(handlerB.receive()).toHaveLength(0);
    });

    it("should reject messages with no transferred port", () => {
      send({ ports: [] as any });
      expect(handlerB.receive()).toHaveLength(0);
    });

    it("should ignore messages when event.isTrusted is false", () => {
      let listener!: (e: MessageEvent<MessageWithMetadata>) => void;
      const channel: Channel = {
        addEventListener: (l) => (listener = l),
        removeEventListener: () => {},
        postMessage: () => {},
      };
      messengerB = new Messenger(channel);
      messengerB.handler = handlerB.handler;

      const event = new MessageEvent<MessageWithMetadata>("message", {
        data: { ...createRequest(), SENDER: "bitwarden-webauthn", senderId: "other" },
        origin: "https://bitwarden.com",
        ports: [],
      });
      listener(event);

      expect(handlerB.receive()).toHaveLength(0);
    });
  });

  // Keykeeper: one window message at document_start hands the content script a private channel,
  // and nothing else goes over the window, so the page never hears PassBundle's passkey messages
  // (DESIGN.md, "What a web page learns from the extension").
  describe("the private channel between the page script and the content script", () => {
    const origin = "https://bitwarden.com";
    type Listener = (event: any) => void;
    const fakePort = () => {
      const listeners: Listener[] = [];
      return {
        listeners,
        addEventListener: jest.fn((_type: string, l: Listener) => listeners.push(l)),
        removeEventListener: jest.fn(),
        postMessage: jest.fn(),
        start: jest.fn(),
        close: jest.fn(),
      };
    };
    const fakeWindow = () => {
      const listeners: { listener: Listener; options: unknown }[] = [];
      const win: any = {
        location: { origin },
        postMessage: jest.fn(),
        addEventListener: jest.fn((_type: string, listener: Listener, options: unknown) =>
          listeners.push({ listener, options }),
        ),
        removeEventListener: jest.fn(),
      };
      win.listeners = listeners;
      return win;
    };
    const handshake = (win: any, port: unknown, overrides: Record<string, unknown> = {}) => {
      const event = {
        source: win,
        origin,
        data: { SENDER: "bitwarden-webauthn", type: KEYKEEPER_CHANNEL_HANDSHAKE },
        ports: [port],
        stopImmediatePropagation: jest.fn(),
        ...overrides,
      };
      win.listeners.forEach(({ listener }: { listener: Listener }) => listener(event));
      return event;
    };

    it("the page script hands the content script one end of a channel, in one window message", async () => {
      const win = fakeWindow();
      const pagePort = fakePort();
      const otherPort = fakePort();
      (window as any).MessageChannel = jest
        .fn()
        .mockReturnValueOnce({ port1: pagePort, port2: otherPort })
        .mockImplementation(() => new MockMessageChannel());

      const messenger = Messenger.forDOMCommunication(win, "page");
      void messenger.request(createRequest());

      expect(win.postMessage).toHaveBeenCalledTimes(1);
      expect(win.postMessage).toHaveBeenCalledWith(
        { SENDER: "bitwarden-webauthn", type: KEYKEEPER_CHANNEL_HANDSHAKE },
        origin,
        [otherPort],
      );
      expect(pagePort.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({ SENDER: "bitwarden-webauthn" }),
        [expect.anything()],
      );
      (window as any).MessageChannel = MockMessageChannel;
    });

    it("the content script listens first, takes the first channel, and keeps every handshake from the page", () => {
      const win = fakeWindow();
      const first = fakePort();
      const second = fakePort();
      const messenger = Messenger.forDOMCommunication(win, "content");
      messenger.handler = jest.fn();

      expect(win.addEventListener).toHaveBeenCalledWith("message", expect.any(Function), {
        capture: true,
      });
      const one = handshake(win, first);
      const two = handshake(win, second);

      expect(one.stopImmediatePropagation).toHaveBeenCalled();
      expect(two.stopImmediatePropagation).toHaveBeenCalled();
      expect(first.addEventListener).toHaveBeenCalledWith("message", expect.any(Function));
      expect(first.start).toHaveBeenCalled();
      expect(second.addEventListener).not.toHaveBeenCalled();
      expect(win.postMessage).not.toHaveBeenCalled();
    });

    it.each([
      ["another window", (win: any) => ({ source: {} })],
      ["another origin", () => ({ origin: "https://elsewhere.test" })],
      ["another kind of message", () => ({ data: { SENDER: "bitwarden-webauthn", type: 0 } })],
    ])("the content script takes no channel from %s", (_name, overrides) => {
      const win = fakeWindow();
      const port = fakePort();
      Messenger.forDOMCommunication(win, "content");

      handshake(win, port, overrides(win));

      expect(port.addEventListener).not.toHaveBeenCalled();
    });

    it("the content script's request fails at once before it has a channel", async () => {
      const messenger = Messenger.forDOMCommunication(fakeWindow(), "content");

      await expect(messenger.request(createRequest())).rejects.toThrow("Not connected");
    });

    it("takes a request on the private channel, which has no origin", async () => {
      const win = fakeWindow();
      const port = fakePort();
      const messenger = Messenger.forDOMCommunication(win, "content");
      const handler = jest.fn().mockResolvedValue(undefined);
      messenger.handler = handler;
      handshake(win, port);
      const reply = { postMessage: jest.fn(), close: jest.fn(), onmessage: null as unknown };

      await port.listeners[0]({
        isTrusted: true,
        origin: "",
        data: { ...createRequest(), SENDER: "bitwarden-webauthn", senderId: "page" },
        ports: [reply],
      });

      expect(handler).toHaveBeenCalled();
    });
  });

  describe("destroy", () => {
    beforeEach(() => {
      /**
       * In Jest's jsdom environment, there is an issue where event listeners are not
       * triggered upon dispatching an event. This is a workaround to mock the EventTarget
       */
      window.EventTarget = MockEventTarget as any;
    });

    it("should remove the message event listener", async () => {
      const channelPair = new TestChannelPair();
      const addEventListenerSpy = jest.spyOn(channelPair.channelA, "addEventListener");
      const removeEventListenerSpy = jest.spyOn(channelPair.channelA, "removeEventListener");
      messengerA = new Messenger(channelPair.channelA);
      jest
        .spyOn(messengerA as any, "sendDisconnectCommand")
        .mockImplementation(() => Promise.resolve());

      expect(addEventListenerSpy).toHaveBeenCalled();

      await messengerA.destroy();

      expect(removeEventListenerSpy).toHaveBeenCalled();
    });

    it("should dispatch the destroy event on messenger destruction", async () => {
      const request = createRequest();

      void messengerA.request(request);

      const dispatchEventSpy = jest.spyOn((messengerA as any).onDestroy, "dispatchEvent");

      void messengerA.destroy();

      expect(dispatchEventSpy).toHaveBeenCalledWith(expect.any(Event));
    });

    it("should trigger onDestroyListener when the destroy event is dispatched", async () => {
      const request = createRequest();

      void messengerA.request(request);

      const onDestroyListener = jest.fn();
      (messengerA as any).onDestroy.addEventListener("destroy", onDestroyListener);

      void messengerA.destroy();

      expect(onDestroyListener).toHaveBeenCalled();
      const eventArg = onDestroyListener.mock.calls[0][0];
      expect(eventArg).toBeInstanceOf(Event);
      expect(eventArg.type).toBe("destroy");
    });
  });
});

type TestMessage = MessageWithMetadata & { testId: string };

function createRequest(): TestMessage {
  return { testId: Utils.newGuid(), type: "TestRequest" } as any;
}

function createResponse(): TestMessage {
  return { testId: Utils.newGuid(), type: "TestResponse" } as any;
}

class TestChannelPair {
  readonly channelA: Channel;
  readonly channelB: Channel;

  constructor() {
    const broadcastChannel = new MockMessageChannel<MessageWithMetadata>();

    this.channelA = {
      addEventListener: (listener) => (broadcastChannel.port1.onmessage = listener),
      removeEventListener: () => (broadcastChannel.port1.onmessage = null),
      postMessage: (message, port) => broadcastChannel.port1.postMessage(message, port),
    };

    this.channelB = {
      addEventListener: (listener) => (broadcastChannel.port2.onmessage = listener),
      removeEventListener: () => (broadcastChannel.port1.onmessage = null),
      postMessage: (message, port) => broadcastChannel.port2.postMessage(message, port),
    };
  }
}

class TestMessageHandler {
  readonly handler: (
    message: TestMessage,
    abortController?: AbortController,
  ) => Promise<Message | undefined>;

  private receivedMessages: {
    message: TestMessage;
    respond: (response: TestMessage) => void;
    reject: (error: Error) => void;
    abortController?: AbortController;
  }[] = [];

  constructor() {
    this.handler = (message, abortController) =>
      new Promise((resolve, reject) => {
        this.receivedMessages.push({
          message,
          abortController,
          respond: (response) => resolve(response),
          reject: (error) => reject(error),
        });
      });
  }

  receive() {
    const received = this.receivedMessages;
    this.receivedMessages = [];
    return received;
  }
}

class MockMessageChannel<T> {
  port1 = new MockMessagePort<T>();
  port2 = new MockMessagePort<T>();

  constructor() {
    this.port1.remotePort = this.port2;
    this.port2.remotePort = this.port1;
  }
}

class MockMessagePort<T> {
  onmessage: ((ev: MessageEvent<T>) => any) | null = null;
  remotePort!: MockMessagePort<T>;

  postMessage(message: T, port?: MessagePort) {
    const event = {
      isTrusted: true,
      origin: "https://bitwarden.com",
      data: message,
      ports: port ? [port] : [],
    };
    this.remotePort.onmessage?.(event as unknown as MessageEvent<T>);
  }

  close() {
    // Do nothing
  }
}

class MockEventTarget {
  listeners: Record<string, EventListener[]> = {};

  addEventListener(type: string, callback: EventListener) {
    this.listeners[type] = this.listeners[type] || [];
    this.listeners[type].push(callback);
  }

  dispatchEvent(event: Event) {
    (this.listeners[event.type] || []).forEach((callback) => callback(event));
  }

  removeEventListener(type: string, callback: EventListener) {
    this.listeners[type] = (this.listeners[type] || []).filter((listener) => listener !== callback);
  }
}
