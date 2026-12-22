// Keykeeper: "Sign out" on the web vault's Devices page (DESIGN.md, "Sign-in
// history and 'This wasn't me'", in the meta repo), so a lost phone or laptop
// that's still signed in can be signed out from another device. Asked first;
// the device in use isn't signed out here, it uses Log out.

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { keykeeperSignOutDevice } from "@bitwarden/common/auth/keykeeper/sign-ins";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { plainErrorMessage } from "@bitwarden/common/platform/keykeeper/plain-errors";
import { DialogService, ToastService } from "@bitwarden/components";

/** The device, as the Devices page shows it. */
export type KeykeeperDeviceToSignOut = {
  displayName: string;
  identifier: string;
  isCurrentDevice: boolean;
};

export type KeykeeperSignOutServices = {
  apiService: ApiService;
  dialogService: DialogService;
  i18nService: I18nService;
  toastService: ToastService;
};

/**
 * Asks "Sign out <device>?", then signs it out and says so. Whether it was
 * signed out. Nothing is sent for the device in use, or when the person
 * cancels; what went wrong is said in plain words.
 */
export async function keykeeperSignOutDeviceAsked(
  device: KeykeeperDeviceToSignOut,
  services: KeykeeperSignOutServices,
): Promise<boolean> {
  const { apiService, dialogService, i18nService, toastService } = services;
  if (device.isCurrentDevice) {
    toastService.showToast({
      variant: "info",
      message: i18nService.t("keykeeperSignOutUseLogOut"),
    });
    return false;
  }
  const confirmed = await dialogService.openSimpleDialog({
    title: { key: "keykeeperSignOutDeviceTitle", placeholders: [device.displayName] },
    content: { key: "keykeeperSignOutDeviceDesc" },
    acceptButtonText: { key: "keykeeperSignOutDevice" },
    type: "warning",
  });
  if (!confirmed) {
    return false;
  }
  try {
    await keykeeperSignOutDevice(apiService, device.identifier);
  } catch (e) {
    toastService.showToast({ variant: "error", message: plainErrorMessage(e) });
    return false;
  }
  toastService.showToast({
    variant: "success",
    message: i18nService.t("keykeeperDeviceSignedOut", device.displayName),
  });
  return true;
}
