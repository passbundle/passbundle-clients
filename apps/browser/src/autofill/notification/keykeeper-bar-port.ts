// Keykeeper: the save and update bar's frame talks only to the background,
// over a port of its own, and never to the page around it. Upstream's bar read
// the page's origin from its own address, told the page it had loaded (which
// showed a page the extension's address), and took what to show from window
// messages, which the page could send too. The background now sends the bar
// what to show, and only while a prompt is open for the bar's tab
// (notification.background.ts; DESIGN.md, "What a web page learns from the
// extension").

import { NotificationBarIframeInitData, NotificationType } from "./abstractions/notification-bar";

/** The name of the port the bar opens to the background. */
export const NOTIFICATION_BAR_PORT = "keykeeperNotificationBar";

/** The bar page, under the extension's own address. */
export const NOTIFICATION_BAR_PAGE = "notification/bar.html";

/**
 * Whether a message's sender address is the bar page. Chrome can serve a page's frame of the
 * extension under a per-session ID (`use_dynamic_url`), so this goes by the extension's scheme
 * and the page's path rather than its ID: only the extension's own pages reach its background
 * with an extension address (a content script's sender is the web page's address).
 */
export function isNotificationBarPage(url: unknown): boolean {
  if (typeof url !== "string") {
    return false;
  }
  try {
    const page = new URL(url);
    const own = new URL(chrome.runtime.getURL(""));
    return page.protocol === own.protocol && page.pathname === `/${NOTIFICATION_BAR_PAGE}`;
  } catch {
    return false;
  }
}

/** What the background asks a tab to show in its bar, as it sends it with `openNotificationBar`. */
export type NotificationBarOpening = {
  type?: string;
  typeData?: {
    isVaultLocked?: boolean;
    theme?: string;
    removeIndividualVault?: boolean;
    importType?: string;
    launchTimestamp?: number;
    showAnimations?: boolean;
    // Anything else the background puts here goes to the bar as it is.
    [key: string]: unknown;
  };
  params?: unknown;
  isConfirmation?: boolean;
  confirmationData?: NotificationBarIframeInitData["confirmationData"];
};

/**
 * The bar's init data for what the background asks a tab to show: the fields the content script
 * used to pick out, and anything else the background added to `typeData`.
 */
export function notificationBarInitData({
  type,
  typeData,
  params,
  isConfirmation,
  confirmationData,
}: NotificationBarOpening): NotificationBarIframeInitData {
  const {
    isVaultLocked,
    theme,
    removeIndividualVault,
    importType,
    launchTimestamp,
    showAnimations,
    ...rest
  } = typeData ?? {};
  return {
    ...rest,
    type: type as NotificationType,
    isVaultLocked,
    theme: theme as NotificationBarIframeInitData["theme"],
    removeIndividualVault,
    importType,
    launchTimestamp,
    showAnimations,
    params,
    isConfirmation,
    confirmationData,
  };
}
