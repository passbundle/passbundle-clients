import { EVENTS } from "@bitwarden/common/autofill/constants";

import { BrowserApi } from "../../../../platform/browser/browser-api";
import {
  NotificationBarIframeInitData,
  NotificationType,
  NotificationTypes,
} from "../../../notification/abstractions/notification-bar";
import {
  NOTIFICATION_BAR_PAGE,
  notificationBarInitData,
} from "../../../notification/keykeeper-bar-port";
import { sendExtensionMessage, setElementStyles } from "../../../utils";
import {
  NotificationsExtensionMessage,
  OverlayNotificationsContentService as OverlayNotificationsContentServiceInterface,
  OverlayNotificationsExtensionMessageHandlers,
} from "../abstractions/overlay-notifications-content.service";

export class OverlayNotificationsContentService implements OverlayNotificationsContentServiceInterface {
  private notificationBarRootElement: HTMLElement | null = null;
  private notificationBarElement: HTMLElement | null = null;
  private notificationBarIframeElement: HTMLIFrameElement | null = null;
  private notificationBarShadowRoot: ShadowRoot | null = null;
  private currentNotificationBarType: NotificationType | null = null;
  private showAnimations: boolean = true;
  private notificationBarContainerStyles: Partial<CSSStyleDeclaration> = {
    height: "400px",
    width: "430px",
    maxWidth: "calc(100% - 20px)",
    minHeight: "initial",
    top: "10px",
    right: "0px",
    padding: "0",
    position: "fixed",
    zIndex: "2147483647",
    visibility: "visible",
    borderRadius: "4px",
    border: "none",
    backgroundColor: "transparent",
    overflow: "hidden",
    transition: "box-shadow 0.15s ease",
    transitionDelay: "0.15s",
  };

  private notificationBarIframeElementStyles: Partial<CSSStyleDeclaration> = {
    width: "100%",
    height: "100%",
    border: "0",
    display: "block",
    position: "relative",
    transition: "transform 0.15s ease-out, opacity 0.15s ease",
    borderRadius: "4px",
    colorScheme: "auto",
  };

  private readonly extensionMessageHandlers: OverlayNotificationsExtensionMessageHandlers = {
    openNotificationBar: ({ message }) => this.handleOpenNotificationBarMessage(message),
    closeNotificationBar: ({ message }) => this.handleCloseNotificationBarMessage(message),
    adjustNotificationBar: ({ message }) => this.handleAdjustNotificationBarHeightMessage(message),
  };

  constructor() {
    void sendExtensionMessage("checkNotificationQueue");
  }

  /**
   * Returns the message handlers for the content script.
   */
  get messageHandlers() {
    return this.extensionMessageHandlers;
  }

  /**
   * Opens the notification bar with the provided init data. Will trigger a closure
   * of the notification bar if the type of the notification bar changes.
   *
   * @param message - The message containing the initialization data for the notification bar.
   */
  private async handleOpenNotificationBarMessage(message: NotificationsExtensionMessage) {
    if (!message.data) {
      return;
    }
    const { type, typeData } = message.data;

    if (!typeData) {
      return;
    }

    if (this.currentNotificationBarType && type !== this.currentNotificationBarType) {
      this.closeNotificationBar();
    }

    // Keykeeper: the bar gets this from the background itself (keykeeper-bar-port.ts); here
    // it only places the frame and animates it in.
    const initData: NotificationBarIframeInitData = notificationBarInitData(message.data);

    if (globalThis.document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", () => this.openNotificationBar(initData));
      return;
    }

    this.openNotificationBar(initData);
  }

  /**
   * Closes the notification bar. If the message contains a flag to fade out the notification,
   * the notification bar will fade out before being removed from the DOM.
   *
   * @param message - The message containing the data for closing the notification bar.
   */
  private handleCloseNotificationBarMessage(message: NotificationsExtensionMessage) {
    const closedByUser =
      typeof message.data?.closedByUser === "boolean" ? message.data.closedByUser : true;

    // FIXME (PM-33879): `fadeOutNotification` is hardcoded to true;
    // we should remove it in favor of `showAnimations`
    if (message.data?.fadeOutNotification && this.showAnimations) {
      if (this.notificationBarIframeElement) {
        setElementStyles(this.notificationBarIframeElement, { opacity: "0" }, true);
      }
      globalThis.setTimeout(() => this.closeNotificationBar(closedByUser), 150);
      return;
    }

    this.closeNotificationBar(closedByUser);
  }

  /**
   * Adjusts the height of the notification bar.
   *
   * @param message - The message containing the height of the notification bar.
   */
  private handleAdjustNotificationBarHeightMessage(message: NotificationsExtensionMessage) {
    if (this.notificationBarElement && message.data?.height) {
      this.notificationBarElement.style.height = `${message.data.height}px`;
    }
  }

  /**
   * Opens the notification bar with the given initialization data.
   *
   * @param initData
   * @private
   */
  private openNotificationBar(initData: NotificationBarIframeInitData) {
    this.showAnimations = initData.showAnimations ?? true;
    if (!this.notificationBarRootElement && !this.notificationBarIframeElement) {
      this.createNotificationBarIframeElement(initData);
      this.createNotificationBarElement();

      if (this.notificationBarRootElement) {
        globalThis.document.body.appendChild(this.notificationBarRootElement);
      }
      return;
    }
    // Keykeeper: the background has sent the open bar what to show (keykeeper-bar-port.ts).
    this.currentNotificationBarType = initData.type ?? null;
  }

  /**
   * Creates the iframe element for the notification bar.
   *
   * @param initData - The initialization data for the notification bar.
   */
  private createNotificationBarIframeElement(initData: NotificationBarIframeInitData) {
    const isNotificationFresh =
      initData.launchTimestamp && Date.now() - initData.launchTimestamp < 250;

    this.currentNotificationBarType = initData.type ?? null;
    this.notificationBarIframeElement = globalThis.document.createElement("iframe");
    this.notificationBarIframeElement.id = "bit-notification-bar-iframe";
    // Keykeeper: with nothing about the page in its address (keykeeper-bar-port.ts).
    this.notificationBarIframeElement.src = BrowserApi.getRuntimeURL(NOTIFICATION_BAR_PAGE);
    this.notificationBarIframeElement.setAttribute("credentialless", "");
    const skipAnimation = !this.showAnimations;
    setElementStyles(
      this.notificationBarIframeElement,
      {
        ...this.notificationBarIframeElementStyles,
        ...(skipAnimation ? { transition: "none" } : {}),
        transform: isNotificationFresh && !skipAnimation ? "translateX(100%)" : "translateX(0)",
        opacity: skipAnimation ? "1" : isNotificationFresh ? "1" : "0",
      },
      true,
    );
    this.notificationBarIframeElement.addEventListener(
      EVENTS.LOAD,
      this.handleNotificationBarIframeOnLoad,
    );
  }

  /**
   * Handles the load event for the notification bar iframe.
   * This will animate the notification bar into view.
   */
  private handleNotificationBarIframeOnLoad = () => {
    if (this.notificationBarIframeElement) {
      setElementStyles(
        this.notificationBarIframeElement,
        { transform: "translateX(0)", opacity: "1" },
        true,
      );
    }

    this.notificationBarIframeElement?.removeEventListener(
      EVENTS.LOAD,
      this.handleNotificationBarIframeOnLoad,
    );
  };

  /**
   * Creates the container for the notification bar iframe with shadow DOM.
   */
  private createNotificationBarElement() {
    if (this.notificationBarIframeElement) {
      this.notificationBarRootElement = globalThis.document.createElement(
        "bit-notification-bar-root",
      );

      this.notificationBarShadowRoot = this.notificationBarRootElement.attachShadow({
        mode: "closed",
        delegatesFocus: true,
      });

      this.notificationBarElement = globalThis.document.createElement("div");
      this.notificationBarElement.id = "bit-notification-bar";

      const containerStyles = { ...this.notificationBarContainerStyles };
      if (!this.showAnimations) {
        delete containerStyles.transition;
        delete containerStyles.transitionDelay;
      }
      setElementStyles(this.notificationBarElement, containerStyles, true);

      this.notificationBarShadowRoot.appendChild(this.notificationBarElement);
      this.notificationBarElement.appendChild(this.notificationBarIframeElement);
    }
  }

  /**
   * Closes the notification bar. Will trigger a removal of the notification bar
   * from the background queue if the notification bar was closed by the user.
   *
   * @param closedByUserAction - Whether the notification bar was closed by the user.
   */
  private closeNotificationBar(closedByUserAction: boolean = false) {
    if (!this.notificationBarRootElement && !this.notificationBarIframeElement) {
      return;
    }

    this.notificationBarIframeElement?.remove();
    this.notificationBarIframeElement = null;

    this.notificationBarElement?.remove();
    this.notificationBarElement = null;
    this.notificationBarShadowRoot = null;

    this.notificationBarRootElement?.remove();
    this.notificationBarRootElement = null;

    const removableNotificationTypes = new Set([
      NotificationTypes.Add,
      NotificationTypes.Change,
      NotificationTypes.AtRiskPassword,
    ] as NotificationType[]);

    if (
      closedByUserAction &&
      this.currentNotificationBarType &&
      removableNotificationTypes.has(this.currentNotificationBarType)
    ) {
      void sendExtensionMessage("bgRemoveTabFromNotificationQueue");
    }

    this.currentNotificationBarType = null;
  }

  /**
   * Destroys the notification bar.
   */
  destroy() {
    this.closeNotificationBar(true);
  }
}
