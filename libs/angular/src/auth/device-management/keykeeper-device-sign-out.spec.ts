import { mock } from "jest-mock-extended";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { PLAIN_ERRORS } from "@bitwarden/common/platform/keykeeper/plain-errors";
import { DialogService, ToastService } from "@bitwarden/components";

import { keykeeperSignOutDeviceAsked } from "./keykeeper-device-sign-out";

/** An error as the server sends it, as the ApiService turns it into an ErrorResponse. */
const server = (status: number, message: string) =>
  new ErrorResponse(
    {
      message,
      validationErrors: { "": [message] },
      ErrorModel: { Message: message, Object: "error" },
      object: "error",
    },
    status,
  );

/**
 * "Sign out" on the Devices page: asked first, sent only once the person says
 * so, and never for the device in use, which uses Log out. What went wrong is
 * said in plain words.
 */
describe("signing a device out from the Devices page", () => {
  const phone = { displayName: "Android", identifier: "lost-phone", isCurrentDevice: false };

  function services(confirmed: boolean) {
    const apiService = mock<ApiService>();
    const dialogService = mock<DialogService>();
    const i18nService = mock<I18nService>();
    const toastService = mock<ToastService>();
    dialogService.openSimpleDialog.mockResolvedValue(confirmed);
    i18nService.t.mockImplementation((key: string, ...args: unknown[]) => [key, ...args].join(" "));
    return { apiService, dialogService, i18nService, toastService };
  }

  it("asks, then signs the device out by its identifier and says so", async () => {
    const s = services(true);
    s.apiService.send.mockResolvedValue({ signedOut: "An app on Android" });
    expect(await keykeeperSignOutDeviceAsked(phone, s)).toBe(true);
    expect(s.dialogService.openSimpleDialog).toHaveBeenCalledWith({
      title: { key: "keykeeperSignOutDeviceTitle", placeholders: ["Android"] },
      content: { key: "keykeeperSignOutDeviceDesc" },
      acceptButtonText: { key: "keykeeperSignOutDevice" },
      type: "warning",
    });
    expect(s.apiService.send).toHaveBeenCalledWith(
      "POST",
      "/keykeeper/sign-ins/lost-phone/sign-out",
      null,
      true,
      true,
    );
    expect(s.toastService.showToast).toHaveBeenCalledWith({
      variant: "success",
      message: "keykeeperDeviceSignedOut Android",
    });
  });

  it("sends nothing when the person cancels", async () => {
    const s = services(false);
    expect(await keykeeperSignOutDeviceAsked(phone, s)).toBe(false);
    expect(s.apiService.send).not.toHaveBeenCalled();
    expect(s.toastService.showToast).not.toHaveBeenCalled();
  });

  it("doesn't sign out the device in use, and says to use Log out", async () => {
    const s = services(true);
    const here = { ...phone, isCurrentDevice: true };
    expect(await keykeeperSignOutDeviceAsked(here, s)).toBe(false);
    expect(s.dialogService.openSimpleDialog).not.toHaveBeenCalled();
    expect(s.apiService.send).not.toHaveBeenCalled();
    expect(s.toastService.showToast).toHaveBeenCalledWith({
      variant: "info",
      message: "keykeeperSignOutUseLogOut",
    });
  });

  it("says the server's own sentence when it refuses", async () => {
    const s = services(true);
    s.apiService.send.mockRejectedValue(
      server(404, "That device isn't signed in to your account."),
    );
    expect(await keykeeperSignOutDeviceAsked(phone, s)).toBe(false);
    expect(s.toastService.showToast).toHaveBeenCalledWith({
      variant: "error",
      message: "That device isn't signed in to your account.",
    });
  });

  it.each([
    ["the server can't be reached", new TypeError("Failed to fetch"), PLAIN_ERRORS.offline],
    ["the server had a problem", server(502, "Bad Gateway"), PLAIN_ERRORS.serverProblem],
    ["it was tried too often", server(429, "Too many requests"), PLAIN_ERRORS.tooMany],
  ])("says so in plain words when %s", async (_, error, said) => {
    const s = services(true);
    s.apiService.send.mockRejectedValue(error);
    expect(await keykeeperSignOutDeviceAsked(phone, s)).toBe(false);
    expect(s.toastService.showToast).toHaveBeenCalledWith({ variant: "error", message: said });
  });
});
