import { render } from "lit";

import { Theme, ThemeTypes } from "@bitwarden/common/platform/enums";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import type { FolderView } from "@bitwarden/common/vault/models/view/folder.view";

import { NotificationCipherData } from "../content/components/cipher/types";
import { CollectionView, I18n, OrgView } from "../content/components/common-types";
import { AtRiskNotification } from "../content/components/notification/at-risk-password/container";
import { NotificationConfirmationContainer } from "../content/components/notification/confirmation/container";
import { NotificationContainer } from "../content/components/notification/container";
import { KeykeeperNudgeRow } from "../content/components/notification/keykeeper-nudge";
import { selectedCipher as selectedCipherSignal } from "../content/components/signals/selected-cipher";
import { selectedFolder as selectedFolderSignal } from "../content/components/signals/selected-folder";
import { selectedVault as selectedVaultSignal } from "../content/components/signals/selected-vault";

import {
  NotificationBarWindowMessageHandlers,
  NotificationBarWindowMessage,
  NotificationBarIframeInitData,
  NotificationType,
  NotificationTypes,
} from "./abstractions/notification-bar";
import { isAtRiskPasswordNotification } from "./utils";

let notificationBarIframeInitData: NotificationBarIframeInitData = {};
let windowMessageOrigin: string;
/**
 * Keykeeper: counts what the bar was asked to show. The background opens the save prompt again
 * each time the tab changes (its page loading, its title or icon), and the prompt draws itself only
 * once the background has answered four questions. When a save finished meanwhile, "Login saved"
 * showed and then the prompt, asked for before the save, drew itself over it, and its Save did
 * nothing more. A prompt now draws itself only while it's still the latest thing asked for.
 */
let keykeeperShown = 0;

const urlParams = new URLSearchParams(globalThis.location.search);
const trustedParentOrigin = urlParams.get("parentOrigin");

if (trustedParentOrigin) {
  windowMessageOrigin = trustedParentOrigin;
}

const notificationBarWindowMessageHandlers: NotificationBarWindowMessageHandlers = {
  initNotificationBar: ({ message }) => initNotificationBar(message),
  saveCipherAttemptCompleted: ({ message }) => handleSaveCipherConfirmation(message),
};

globalThis.addEventListener("load", load);

function load() {
  setupWindowMessageListener();
  postMessageToParent({ command: "initNotificationBar" });
}

function getI18n() {
  return {
    appName: chrome.i18n.getMessage("appName"),
    atRiskPassword: chrome.i18n.getMessage("atRiskPassword"),
    changePassword: chrome.i18n.getMessage("changePassword"),
    close: chrome.i18n.getMessage("close"),
    collection: chrome.i18n.getMessage("collection"),
    folder: chrome.i18n.getMessage("folder"),
    loginSaveConfirmation: chrome.i18n.getMessage("loginSaveConfirmation"),
    loginSaveSuccess: chrome.i18n.getMessage("loginSaveSuccess"),
    loginUpdatedConfirmation: chrome.i18n.getMessage("loginUpdatedConfirmation"),
    loginUpdateSuccess: chrome.i18n.getMessage("loginUpdateSuccess"),
    loginUpdateTaskSuccess: chrome.i18n.getMessage("loginUpdateTaskSuccess"),
    loginUpdateTaskSuccessAdditional: chrome.i18n.getMessage("loginUpdateTaskSuccessAdditional"),
    myVault: chrome.i18n.getMessage("myVault"),
    never: chrome.i18n.getMessage("never"),
    newItem: chrome.i18n.getMessage("newItem"),
    nextSecurityTaskAction: chrome.i18n.getMessage("nextSecurityTaskAction"),
    notificationAddDesc: chrome.i18n.getMessage("notificationAddDesc"),
    notificationAddSave: chrome.i18n.getMessage("notificationAddSave"),
    notificationChangeDesc: chrome.i18n.getMessage("notificationChangeDesc"),
    notificationEdit: chrome.i18n.getMessage("edit"),
    notificationEditTooltip: chrome.i18n.getMessage("notificationEditTooltip"),
    notificationLoginSaveConfirmation: chrome.i18n.getMessage("notificationLoginSaveConfirmation"),
    notificationLoginUpdatedConfirmation: chrome.i18n.getMessage(
      "notificationLoginUpdatedConfirmation",
    ),
    notificationUnlock: chrome.i18n.getMessage("notificationUnlock"),
    notificationUnlockDesc: chrome.i18n.getMessage("notificationUnlockDesc"),
    notificationUpdate: chrome.i18n.getMessage("notificationChangeSave"),
    notificationViewAria: chrome.i18n.getMessage("notificationViewAria"),
    saveAction: chrome.i18n.getMessage("notificationAddSave"),
    saveAsNewLoginAction: chrome.i18n.getMessage("saveAsNewLoginAction"),
    saveFailure: chrome.i18n.getMessage("saveFailure"),
    saveFailureDetails: chrome.i18n.getMessage("saveFailureDetails"),
    saveLogin: chrome.i18n.getMessage("saveLogin"),
    typeLogin: chrome.i18n.getMessage("typeLogin"),
    unlockToSave: chrome.i18n.getMessage("unlockToSave"),
    updateLogin: chrome.i18n.getMessage("updateLogin"),
    updateLoginAction: chrome.i18n.getMessage("updateLoginAction"),
    vault: chrome.i18n.getMessage("vault"),
    view: chrome.i18n.getMessage("view"),
    keykeeperNudgeWork: chrome.i18n.getMessage("keykeeperNudgeWork"),
    keykeeperNudgePersonal: chrome.i18n.getMessage("keykeeperNudgePersonal"),
    keykeeperSaveInWork: chrome.i18n.getMessage("keykeeperSaveInWork"),
    keykeeperSaveInPersonal: chrome.i18n.getMessage("keykeeperSaveInPersonal"),
    keykeeperNudgeNo: chrome.i18n.getMessage("keykeeperNudgeNo"),
    keykeeperSavedInWork: chrome.i18n.getMessage("keykeeperSavedInWork"),
    keykeeperSavedInPersonal: chrome.i18n.getMessage("keykeeperSavedInPersonal"),
  };
}

/**
 * Returns the localized header message for the notification bar based on the notification type.
 *
 * @returns The localized header message string, or undefined if the type is not recognized.
 */
export function getNotificationHeaderMessage(i18n: I18n, type?: NotificationType) {
  return type
    ? {
        [NotificationTypes.Add]: i18n.saveLogin,
        [NotificationTypes.Change]: i18n.updateLogin,
        [NotificationTypes.Unlock]: i18n.unlockToSave,
        [NotificationTypes.AtRiskPassword]: i18n.atRiskPassword,
      }[type]
    : undefined;
}

/**
 * Returns the localized header message for the confirmation message bar based on the notification type.
 *
 * @returns The localized header message string, or undefined if the type is not recognized.
 */
export function getConfirmationHeaderMessage(i18n: I18n, type?: NotificationType, error?: string) {
  if (error) {
    return i18n.saveFailure;
  }

  return type
    ? {
        [NotificationTypes.Add]: i18n.loginSaveSuccess,
        [NotificationTypes.Change]: i18n.loginUpdateSuccess,
        [NotificationTypes.Unlock]: "",
        [NotificationTypes.AtRiskPassword]: "",
      }[type]
    : undefined;
}

/**
 * Appends the header message to the document title.
 * If the header message is already present, it avoids duplication.
 */
export function appendHeaderMessageToTitle(headerMessage?: string) {
  if (!headerMessage) {
    return;
  }
  const baseTitle = document.title.split(" - ")[0];
  document.title = `${baseTitle} - ${headerMessage}`;
}

/**
 * Determines the effective notification type to use based on initialization data.
 *
 * If the vault is locked, the notification type will be set to `Unlock`.
 * Otherwise, the type provided in the init data is returned.
 *
 * @returns The resolved `NotificationType` to be used for rendering logic.
 */
function resolveNotificationType(initData: NotificationBarIframeInitData): NotificationType {
  if (initData.isVaultLocked) {
    return NotificationTypes.Unlock;
  }

  return initData.type as NotificationType;
}

/**
 * Returns the appropriate test ID based on the resolved notification type.
 *
 * @param type - The resolved NotificationType.
 * @param isConfirmation - Optional flag for confirmation vs. notification container.
 */
export function getNotificationTestId(
  notificationType: NotificationType,
  isConfirmation = false,
): string {
  if (isConfirmation) {
    return "confirmation-notification-bar";
  }

  return {
    [NotificationTypes.Unlock]: "unlock-notification-bar",
    [NotificationTypes.Add]: "save-notification-bar",
    [NotificationTypes.Change]: "update-notification-bar",
    [NotificationTypes.AtRiskPassword]: "at-risk-notification-bar",
  }[notificationType];
}

async function initNotificationBar(message: NotificationBarWindowMessage) {
  const { initData } = message;
  if (!initData) {
    return;
  }

  notificationBarIframeInitData = initData;
  // Keykeeper: this prompt is now the latest (keykeeperShown).
  const shown = ++keykeeperShown;

  if (initData.isConfirmation) {
    return handleSaveCipherConfirmation({
      command: "saveCipherAttemptCompleted",
      data: initData.confirmationData,
    });
  }

  const {
    isVaultLocked,
    removeIndividualVault: personalVaultDisallowed,
    theme,
  } = notificationBarIframeInitData;
  const i18n = getI18n();
  const resolvedTheme = getResolvedTheme(theme ?? ThemeTypes.Light);

  const notificationType = resolveNotificationType(notificationBarIframeInitData);
  const headerMessage = getNotificationHeaderMessage(i18n, notificationType);
  const notificationTestId = getNotificationTestId(notificationType);
  appendHeaderMessageToTitle(headerMessage);

  if (isVaultLocked) {
    const notificationConfig = {
      ...notificationBarIframeInitData,
      headerMessage,
      type: notificationType,
      notificationTestId,
      theme: resolvedTheme,
      personalVaultIsAllowed: !personalVaultDisallowed,
      handleCloseNotification,
      handleEditOrUpdateAction,
      i18n,
    };

    const handleSaveAction = () => {
      // cipher ID is null while vault is locked.
      sendSaveCipherMessage(null, true);

      render(
        NotificationContainer({
          ...notificationConfig,
          handleSaveAction: () => {},
          isLoading: true,
        }),
        document.body,
      );
    };

    const UnlockNotification = NotificationContainer({ ...notificationConfig, handleSaveAction });

    return render(UnlockNotification, document.body);
  }

  // Handle AtRiskPasswordNotification render
  if (isAtRiskPasswordNotification(notificationBarIframeInitData)) {
    return render(
      AtRiskNotification({
        ...notificationBarIframeInitData,
        type: notificationBarIframeInitData.type,
        theme: resolvedTheme,
        i18n,
        notificationTestId,
        params: notificationBarIframeInitData.params,
        handleCloseNotification,
        handleChangePasswordClick: notificationBarIframeInitData.params.hasPasswordChangeUri
          ? handleChangePasswordClick
          : undefined,
      }),
      document.body,
    );
  }

  // Default scenario: add or update password
  const orgId = selectedVaultSignal.get();

  await Promise.all([
    new Promise<OrgView[]>((resolve) => sendPlatformMessage({ command: "bgGetOrgData" }, resolve)),
    new Promise<FolderView[]>((resolve) =>
      sendPlatformMessage({ command: "bgGetFolderData" }, resolve),
    ),
    new Promise<NotificationCipherData[]>((resolve) =>
      sendPlatformMessage({ command: "bgGetDecryptedCiphers" }, resolve),
    ),
    new Promise<CollectionView[]>((resolve) =>
      sendPlatformMessage({ command: "bgGetCollectionData", orgId }, resolve),
    ),
  ]).then(([organizations, folders, ciphers, collections]) => {
    // Keykeeper: a confirmation or another prompt came while the background answered.
    if (shown !== keykeeperShown) {
      return;
    }
    notificationBarIframeInitData = {
      ...notificationBarIframeInitData,
      organizations,
      folders,
      ciphers,
      collections,
    };

    // @TODO use context to avoid prop drilling
    const renderPrompt = (keykeeperSaving = false): void => {
      // Keykeeper: drawn again after "No" or "Save in ...", unless something newer came.
      if (shown !== keykeeperShown) {
        return;
      }
      render(
        NotificationContainer({
          ...notificationBarIframeInitData,
          headerMessage,
          type: notificationType,
          theme: resolvedTheme,
          notificationTestId,
          personalVaultIsAllowed: !personalVaultDisallowed,
          handleCloseNotification,
          handleSaveAction,
          handleEditOrUpdateAction,
          i18n,
          keykeeperNudge: keykeeperNudgeFor(
            notificationType,
            i18n,
            resolvedTheme,
            keykeeperSaving,
            {
              save: () => renderPrompt(true),
              no: () => renderPrompt(),
            },
          ),
        }),
        document.body,
      );
    };
    return renderPrompt();
  });

  function handleEditOrUpdateAction(e: Event) {
    e.preventDefault();
    sendSaveCipherMessage(selectedCipherSignal.get(), notificationType === NotificationTypes.Add);
  }
}

function handleChangePasswordClick(e: Event) {
  // Guard against any default browser action (e.g., form submission) so only
  // the background service worker message triggers navigation.
  e.preventDefault();
  sendPlatformMessage({ command: "bgOpenChangePasswordUrl" });
}

function handleCloseNotification(e: Event) {
  e.preventDefault();
  sendPlatformMessage({
    command: "bgCloseNotificationBar",
    // FIXME (PM-33879): This value should be replaced with the resolved
    // user preference and/or removed entirely
    fadeOutNotification: true,
  });
}

/**
 * Keykeeper: the offer to save in the person's other account, for a new login, while it's there:
 * "Save in ..." saves it there in the background, and "No" puts the offer away for good on this
 * site (DESIGN.md, "Work and personal", "Nudges both ways").
 */
function keykeeperNudgeFor(
  type: NotificationType,
  i18n: I18n,
  theme: Theme,
  saving: boolean,
  redraw: { save: () => void; no: () => void },
) {
  const nudge = notificationBarIframeInitData.keykeeper?.nudge;
  if (nudge == null || type !== NotificationTypes.Add) {
    return undefined;
  }
  const toWork = nudge.to === "work";
  return KeykeeperNudgeRow({
    message: toWork ? i18n.keykeeperNudgeWork : i18n.keykeeperNudgePersonal,
    email: nudge.email,
    saveText: toWork ? i18n.keykeeperSaveInWork : i18n.keykeeperSaveInPersonal,
    noText: i18n.keykeeperNudgeNo,
    isLoading: saving,
    theme,
    handleSave: (e: Event) => {
      e.preventDefault();
      sendPlatformMessage({ command: "bgKeykeeperSaveInOtherAccount" });
      redraw.save();
    },
    handleNo: (e: Event) => {
      e.preventDefault();
      sendPlatformMessage({ command: "bgKeykeeperNudgeNo" });
      notificationBarIframeInitData = {
        ...notificationBarIframeInitData,
        keykeeper: { ...notificationBarIframeInitData.keykeeper, nudge: undefined },
      };
      redraw.no();
    },
  });
}

function handleSaveAction(e: Event) {
  const selectedCipher = selectedCipherSignal.get();
  const selectedVault = selectedVaultSignal.get();
  const selectedFolder = selectedFolderSignal.get();

  // Keykeeper: under "Remove individual vault", Save puts a new login in the person's own folder,
  // without the editor (DESIGN.md, "Work and personal").
  if (notificationBarIframeInitData.keykeeper?.ownFolder) {
    e.preventDefault();
    sendSaveCipherMessage(selectedCipher, false);
    return;
  }

  if (selectedVault.length > 1) {
    openAddEditVaultItemPopout(e, {
      organizationId: selectedVault,
      ...(selectedFolder?.length > 1 ? { folder: selectedFolder } : {}),
    });
    handleCloseNotification(e);
    return;
  }

  e.preventDefault();
  sendSaveCipherMessage(selectedCipher, removeIndividualVault(), selectedFolder);
  if (removeIndividualVault()) {
    return;
  }
}

function sendSaveCipherMessage(cipherId: CipherView["id"] | null, edit: boolean, folder?: string) {
  sendPlatformMessage({
    command: "bgSaveCipher",
    cipherId,
    folder,
    edit,
  });
}

function openAddEditVaultItemPopout(
  e: Event,
  options: {
    cipherId?: string;
    organizationId?: string;
    folder?: string;
  },
) {
  e.preventDefault();
  sendPlatformMessage({
    command: "bgOpenAddEditVaultItemPopout",
    ...options,
  });
}

function openViewVaultItemPopout(cipherId: string) {
  sendPlatformMessage({
    command: "bgOpenViewVaultItemPopout",
    cipherId,
  });
}

function handleSaveCipherConfirmation(message: NotificationBarWindowMessage) {
  // Keykeeper: the confirmation is now the latest, over any prompt still waiting (keykeeperShown).
  keykeeperShown++;
  const { theme, type } = notificationBarIframeInitData;
  const { error, data } = message;
  const { cipherId, task, itemName, keykeeperSavedIn } = data || {};
  const i18n = getI18n();
  const resolvedTheme = getResolvedTheme(theme ?? ThemeTypes.Light);
  const resolvedType = resolveNotificationType(notificationBarIframeInitData);
  // Keykeeper: a login saved in the person's other account says which.
  const headerMessage =
    !error && keykeeperSavedIn != null
      ? keykeeperSavedIn === "work"
        ? i18n.keykeeperSavedInWork
        : i18n.keykeeperSavedInPersonal
      : getConfirmationHeaderMessage(i18n, resolvedType, error);
  const notificationTestId = getNotificationTestId(resolvedType, true);
  appendHeaderMessageToTitle(headerMessage);

  globalThis.setTimeout(() => sendPlatformMessage({ command: "bgCloseNotificationBar" }), 5000);

  return render(
    NotificationConfirmationContainer({
      ...notificationBarIframeInitData,
      error,
      handleCloseNotification,
      handleOpenTasks: () => sendPlatformMessage({ command: "bgOpenAtRiskPasswords" }),
      handleOpenVault: (e: Event) =>
        cipherId ? openViewVaultItemPopout(cipherId) : openAddEditVaultItemPopout(e, {}),
      headerMessage,
      i18n,
      itemName: itemName ?? i18n.typeLogin,
      notificationTestId,
      task,
      theme: resolvedTheme,
      type: type as NotificationType,
    }),
    document.body,
  );
}

function sendPlatformMessage(
  msg: Record<string, unknown>,
  responseCallback?: (response: any) => void,
) {
  chrome.runtime.sendMessage(msg, (response) => {
    if (responseCallback) {
      responseCallback(response);
    }
  });
}

function removeIndividualVault(): boolean {
  return Boolean(notificationBarIframeInitData?.removeIndividualVault);
}

function setupWindowMessageListener() {
  globalThis.addEventListener("message", handleWindowMessage);
}

function handleWindowMessage(event: MessageEvent) {
  if (event?.source !== globalThis.parent) {
    return;
  }

  const message = event.data as NotificationBarWindowMessage;
  if (!message?.command) {
    return;
  }

  if (!windowMessageOrigin || event.origin !== windowMessageOrigin) {
    return;
  }

  if (
    message.command === "initNotificationBar" &&
    message.parentOrigin &&
    message.parentOrigin !== event.origin
  ) {
    return;
  }

  const handler = notificationBarWindowMessageHandlers[message.command];
  if (!handler) {
    return;
  }

  handler({ message });
}

function getTheme(globalThis: any, theme: NotificationBarIframeInitData["theme"]) {
  if (theme === ThemeTypes.System) {
    return globalThis.matchMedia("(prefers-color-scheme: dark)").matches
      ? ThemeTypes.Dark
      : ThemeTypes.Light;
  }

  return theme;
}

function getResolvedTheme(theme: Theme) {
  const themeType = getTheme(globalThis, theme);

  // There are other possible passed theme values, but for now, resolve to dark or light
  const resolvedTheme: Theme = themeType === ThemeTypes.Dark ? ThemeTypes.Dark : ThemeTypes.Light;
  return resolvedTheme;
}

function postMessageToParent(message: NotificationBarWindowMessage) {
  if (!windowMessageOrigin) {
    return;
  }
  globalThis.parent.postMessage(message, windowMessageOrigin);
}
