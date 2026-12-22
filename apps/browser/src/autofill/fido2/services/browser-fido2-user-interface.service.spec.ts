import { mock } from "jest-mock-extended";

import { AuthService } from "@bitwarden/common/auth/abstractions/auth.service";
import { AuthenticationStatus } from "@bitwarden/common/auth/enums/authentication-status";

import { BrowserApi } from "../../../platform/browser/browser-api";
// FIXME (PM-22628): Popup imports are forbidden in background
// eslint-disable-next-line no-restricted-imports
import * as popoutWindow from "../../../vault/popup/utils/vault-popout-window";

import {
  BrowserFido2MessageTypes,
  BrowserFido2UserInterfaceSession,
} from "./browser-fido2-user-interface.service";

// Keykeeper: asking again before a passkey sign-in (DESIGN.md, "Asking again before a passkey
// sign-in (D38)"): the window asks once the passkey is picked, even for the one passkey a page's
// own menu offered, and not twice where the vault was unlocked in it for this request.
describe("BrowserFido2UserInterfaceSession, asking again", () => {
  let authService: ReturnType<typeof mock<AuthService>>;
  let session: BrowserFido2UserInterfaceSession;
  let send: jest.SpyInstance;
  let receive: jest.SpyInstance;

  beforeEach(async () => {
    authService = mock<AuthService>();
    authService.getAuthStatus.mockResolvedValue(AuthenticationStatus.Unlocked);
    session = await BrowserFido2UserInterfaceSession.create(authService, false, {
      id: 1,
    } as chrome.tabs.Tab);
    send = jest.spyOn(session as any, "send").mockResolvedValue(undefined);
    receive = jest
      .spyOn(session as any, "receive")
      .mockResolvedValue({ cipherId: "login-1", userVerified: true });
  });

  it("signs without a window for the one passkey a page's own menu offered, as upstream does, where nothing asks again", async () => {
    const answer = await session.pickCredential({
      cipherIds: ["login-1"],
      userVerification: false,
      assumeUserPresence: true,
    });

    expect(send).not.toHaveBeenCalled();
    expect(answer).toEqual({ cipherId: "login-1", userVerified: false });
  });

  it("opens the window and has it ask, even for that one passkey, where a setting asks again", async () => {
    const answer = await session.pickCredential({
      cipherIds: ["login-1"],
      userVerification: false,
      assumeUserPresence: true,
      askAgain: true,
    });

    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        type: BrowserFido2MessageTypes.PickCredentialRequest,
        askAgain: true,
      }),
    );
    expect(receive).toHaveBeenCalledWith(BrowserFido2MessageTypes.PickCredentialResponse);
    expect(answer).toEqual({ cipherId: "login-1", userVerified: true });
  });

  it("doesn't ask twice where the vault was unlocked in the window for this request", async () => {
    authService.getAuthStatus.mockResolvedValue(AuthenticationStatus.Locked);
    jest.spyOn(session as any, "connect").mockResolvedValue(undefined);
    await session.ensureUnlockedVault();

    const one = await session.pickCredential({
      cipherIds: ["login-1"],
      userVerification: false,
      assumeUserPresence: true,
      askAgain: true,
    });
    expect(send).not.toHaveBeenCalled();
    expect(one).toEqual({ cipherId: "login-1", userVerified: true });

    // With several to pick from, the window picks, without asking, and unlocking was the check.
    receive.mockResolvedValue({ cipherId: "login-2", userVerified: false });
    const picked = await session.pickCredential({
      cipherIds: ["login-1", "login-2"],
      userVerification: false,
      askAgain: true,
    });
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ askAgain: false }));
    expect(picked).toEqual({ cipherId: "login-2", userVerified: true });
  });

  it("counts nothing as checked where the vault was already unlocked", async () => {
    receive.mockResolvedValue({ cipherId: "login-1", userVerified: false });

    const answer = await session.pickCredential({
      cipherIds: ["login-1", "login-2"],
      userVerification: false,
      askAgain: true,
    });

    expect(send).toHaveBeenCalledWith(expect.objectContaining({ askAgain: true }));
    expect(answer).toEqual({ cipherId: "login-1", userVerified: false });
  });
});

// Keykeeper: the tab gets focus back only from a window this session opened; a request handed to
// the browser before any window, or one signed without a window, changes no focus (DESIGN.md,
// "What a web page learns from the extension").
describe("BrowserFido2UserInterfaceSession, giving focus back", () => {
  const tab = { id: 4, windowId: 9 } as chrome.tabs.Tab;
  let focusTab: jest.SpyInstance;
  let focusWindow: jest.SpyInstance;

  beforeEach(() => {
    focusTab = jest.spyOn(BrowserApi, "focusTab").mockResolvedValue(undefined);
    focusWindow = jest.spyOn(BrowserApi, "focusWindow").mockResolvedValue(undefined);
    jest.spyOn(popoutWindow, "closeFido2Popout").mockResolvedValue(undefined);
    jest.spyOn(popoutWindow, "openFido2Popout").mockResolvedValue(77);
    jest.spyOn(BrowserApi, "tabSendMessageData").mockResolvedValue(undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("gives no focus back when it opened no window", async () => {
    const session = await BrowserFido2UserInterfaceSession.create(mock<AuthService>(), true, tab);

    await session.close();

    expect(focusTab).not.toHaveBeenCalled();
    expect(focusWindow).not.toHaveBeenCalled();
  });

  it("gives the tab and its window focus back when it closes the window it opened", async () => {
    const session = await BrowserFido2UserInterfaceSession.create(mock<AuthService>(), true, tab);
    (session as any).connected$.next(true);

    await (session as any).connect();
    await session.close();

    expect(popoutWindow.openFido2Popout).toHaveBeenCalled();
    expect(focusTab).toHaveBeenCalledWith(4);
    expect(focusWindow).toHaveBeenCalledWith(9);
  });
});
