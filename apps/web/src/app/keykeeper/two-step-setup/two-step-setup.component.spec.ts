import { NgZone } from "@angular/core";
import { Router } from "@angular/router";
import { mock } from "jest-mock-extended";
import { of } from "rxjs";

import { KEYKEEPER_TWO_STEP_SETUP } from "@bitwarden/auth/angular";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import {
  KEYKEEPER_TYPED_PASSWORD_MS,
  keykeeperForgetTypedPassword,
  keykeeperPasswordTyped,
} from "@bitwarden/common/auth/keykeeper/typed-password";
import { PasswordPreloginService } from "@bitwarden/common/auth/password-prelogin";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import {
  Environment,
  EnvironmentService,
} from "@bitwarden/common/platform/abstractions/environment.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { PLAIN_ERRORS } from "@bitwarden/common/platform/keykeeper/plain-errors";
import { MessageSender } from "@bitwarden/common/platform/messaging";
import { ServerNotificationsService } from "@bitwarden/common/platform/server-notifications";
import { SyncService } from "@bitwarden/common/platform/sync";
import { ToastService } from "@bitwarden/components";

import { KeykeeperTwoStepSetupComponent } from "./two-step-setup.component";

const API = "https://vault.example.test/api";

const info = {
  email: "ana@example.test",
  requiredBy: ["Acme Dental"],
  hasMasterPassword: true,
  methods: { authenticator: true, webauthn: false, duo: false },
};

/** A server's answer, as fetch gives it. */
const answer = (status: number, body: unknown) =>
  ({ status, ok: status >= 200 && status < 300, json: async () => body }) as unknown as Response;

/** The authenticator's details, as Vaultwarden 1.37.5 answers: the key, and the dialog's token. */
const authenticatorDetails = {
  authenticator: { enabled: false, key: "KEY" },
  userVerificationToken: "verification-token",
};

/** A refusal as Vaultwarden sends it. */
const refusal = (message: string) => ({
  message,
  validationErrors: { "": [message] },
  ErrorModel: { Message: message, Object: "error" },
  object: "error",
});

describe("Set up two-step login to continue", () => {
  let fetch: jest.Mock;
  let toastService: ReturnType<typeof mock<ToastService>>;
  const router = mock<Router>();
  const apiService = mock<ApiService>();
  const syncService = mock<SyncService>();
  const accountService = mock<AccountService>();
  const messageSender = mock<MessageSender>();
  const serverNotificationsService = mock<ServerNotificationsService>();
  /** The account that's signed in, if one is. */
  const signedInAs = (account: { id: string } | null) =>
    (accountService.activeAccount$ = of(account) as typeof accountService.activeAccount$);

  function setUp() {
    toastService = mock<ToastService>();
    const environmentService = mock<EnvironmentService>();
    environmentService.environment$ = of({
      getApiUrl: () => API,
      getWebVaultUrl: () => "https://vault.example.test",
    } as unknown as Environment);
    return new KeykeeperTwoStepSetupComponent(
      router,
      environmentService,
      mock<PasswordPreloginService>(),
      // The master password's hash is handed over in these tests; nothing derives one.
      {} as never,
      mock<PlatformUtilsService>(),
      toastService,
      { runOutsideAngular: (fn: () => void) => fn() } as unknown as NgZone,
      apiService,
      syncService,
      accountService,
      messageSender,
      serverNotificationsService,
    );
  }

  /** Answers the page's requests by method and path, in order. */
  function server(...answers: [string, () => Promise<Response>][]) {
    fetch.mockImplementation(async (url: string, init: RequestInit) => {
      const index = answers.findIndex(([route]) => route === `${init.method} ${url}`);
      if (index < 0) {
        throw new Error(`unexpected ${init.method} ${url}`);
      }
      const [[, reply]] = answers.splice(index, 1);
      return reply();
    });
  }

  beforeEach(() => {
    jest.resetAllMocks();
    signedInAs(null);
    sessionStorage.setItem(
      KEYKEEPER_TWO_STEP_SETUP,
      JSON.stringify({ token: "setup-token", requiredBy: ["Acme Dental"] }),
    );
    fetch = jest.fn();
    (globalThis as { fetch?: unknown }).fetch = fetch;
    // The authenticator's QR code library, as the web vault serves it.
    (window as unknown as { QRious?: unknown }).QRious = class {};
  });

  afterEach(() => {
    sessionStorage.clear();
    delete (globalThis as { fetch?: unknown }).fetch;
    delete (window as unknown as { QRious?: unknown }).QRious;
  });

  /** On the authenticator step, with the key read and the master password's hash taken. */
  async function onTheAuthenticatorStep(page: KeykeeperTwoStepSetupComponent) {
    await page.ngOnInit();
    page["held"].masterPasswordHash = "server-hash";
    page["masterPassword"].setValue("");
    await page["startAuthenticator"]();
    expect(page["step"]()).toBe("authenticator");
    page["authenticatorForm"].controls.code.setValue("123 456");
  }

  it.each([
    [["Acme Dental"], "Acme Dental"],
    [["Harbor Print Co."], "Harbor Print Co."],
    [["Acme Dental", "Harbor Print Co."], "Acme Dental and Harbor Print Co."],
  ])("names %j in the sentence, which goes on after them", async (requiredBy, ending) => {
    server([
      `GET ${API}/keykeeper/two-step-setup`,
      async () => answer(200, { ...info, requiredBy }),
    ]);
    const page = setUp();
    await page.ngOnInit();

    expect(page["requiredBy"]()).toBe(ending);
  });

  it("says a wrong code is wrong in plain words, never with the server's time or the address", async () => {
    server(
      [`GET ${API}/keykeeper/two-step-setup`, async () => answer(200, info)],
      [`POST ${API}/two-factor/get-authenticator`, async () => answer(200, authenticatorDetails)],
      [
        `PUT ${API}/two-factor/authenticator`,
        async () =>
          answer(
            400,
            refusal("Invalid TOTP code! Server time: 2026-11-07 15:04:05 UTC IP: 203.0.113.9"),
          ),
      ],
    );
    const page = setUp();
    await onTheAuthenticatorStep(page);

    await page["turnOnAuthenticator"]();

    const [{ message }] = toastService.showToast.mock.calls.at(-1)!;
    expect(message).toBe(
      "That code didn't work. Enter the newest code your authenticator app shows. If it still doesn't work, check that this device's clock sets itself automatically.",
    );
    expect(message).not.toMatch(/203\.0\.113|Server time|UTC/);
    expect(page["step"]()).toBe("authenticator");
  });

  it("says the server had a problem, not nothing, when a proxy answers with a page", async () => {
    server(
      [`GET ${API}/keykeeper/two-step-setup`, async () => answer(200, info)],
      [`POST ${API}/two-factor/get-authenticator`, async () => answer(200, authenticatorDetails)],
      [`PUT ${API}/two-factor/authenticator`, async () => answer(502, null)],
    );
    const page = setUp();
    await onTheAuthenticatorStep(page);

    await page["turnOnAuthenticator"]();

    expect(toastService.showToast).toHaveBeenLastCalledWith({
      variant: "error",
      message: PLAIN_ERRORS.serverProblem,
    });
  });

  it("says when the server can't be reached, rather than 'Failed to fetch'", async () => {
    server(
      [`GET ${API}/keykeeper/two-step-setup`, async () => answer(200, info)],
      [
        `POST ${API}/two-factor/get-authenticator`,
        () => Promise.reject(new TypeError("Failed to fetch")),
      ],
    );
    const page = setUp();
    await page.ngOnInit();
    page["held"].masterPasswordHash = "server-hash";

    await page["startAuthenticator"]();

    expect(toastService.showToast).toHaveBeenLastCalledWith({
      variant: "error",
      message: PLAIN_ERRORS.offline,
    });
    expect(page["step"]()).toBe("choose");
  });

  it("offers to try again when the page couldn't load, and keeps the master password's hash", async () => {
    server(
      [
        `GET ${API}/keykeeper/two-step-setup`,
        () => Promise.reject(new TypeError("Failed to fetch")),
      ],
      [`GET ${API}/keykeeper/two-step-setup`, async () => answer(200, info)],
    );
    const page = setUp();
    page["held"].masterPasswordHash = "server-hash";

    await page.ngOnInit();
    expect(page["step"]()).toBe("problem");
    expect(page["problem"]()).toBe(PLAIN_ERRORS.offline);
    expect(page["canRetry"]()).toBe(true);

    await page["retry"]();
    expect(page["step"]()).toBe("choose");
    expect(page["haveHash"]()).toBe(true);
  });

  it("says to sign in again, and offers nothing else, when the setup session ended", async () => {
    server([`GET ${API}/keykeeper/two-step-setup`, async () => answer(401, null)]);
    const page = setUp();

    await page.ngOnInit();

    expect(page["step"]()).toBe("problem");
    expect(page["problem"]()).toBe("This setup session expired. Sign in again.");
    expect(page["canRetry"]()).toBe(false);
  });

  describe("in a web vault a rule holds back to it", () => {
    /** The server's answers to the web vault's own session. */
    const session = (answers: Record<string, unknown>) =>
      apiService.send.mockImplementation(async (method, path) => {
        const key = `${method} ${path}`;
        if (!(key in answers)) {
          throw new Error(`unexpected ${key}`);
        }
        const reply = answers[key];
        if (reply instanceof Error || reply instanceof ErrorResponse) {
          throw reply;
        }
        return reply;
      });
    const harbor = { ...info, email: "nora@example.test", requiredBy: ["Harbor Print Co."] };

    beforeEach(() => {
      sessionStorage.clear();
      signedInAs({ id: "nora" });
      jest.useFakeTimers({ now: 1_000_000 });
    });

    afterEach(() => {
      keykeeperForgetTypedPassword();
      jest.useRealTimers();
    });

    it("sets it up with that session, and goes on into the vault without signing in again", async () => {
      session({
        "GET /keykeeper/two-step-setup": harbor,
        "POST /two-factor/get-authenticator": authenticatorDetails,
        "PUT /two-factor/authenticator": { keykeeperRecoveryCode: "a recovery code" },
      });
      keykeeperPasswordTyped("nora@example.test", "typed-hash");
      const page = setUp();
      await page.ngOnInit();

      expect(page["requiredBy"]()).toBe("Harbor Print Co.");
      expect(page["haveHash"]()).toBe(true);
      await page["startAuthenticator"]();
      expect(apiService.send).toHaveBeenCalledWith(
        "POST",
        "/two-factor/get-authenticator",
        { masterPasswordHash: "typed-hash" },
        true,
        true,
      );
      page["authenticatorForm"].controls.code.setValue("123 456");
      await page["turnOnAuthenticator"]();
      expect(page["step"]()).toBe("done");
      expect(page["recoveryCode"]()).toBe("a recovery code");
      expect(router.navigate).not.toHaveBeenCalled();

      await page["leave"]();
      expect(syncService.fullSync).toHaveBeenCalledWith(true);
      expect(router.navigate).toHaveBeenCalledWith(["/vault"]);
      expect(serverNotificationsService.reconnectFromActivity).toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    });

    it("doesn't ask for a master password typed in this page less than 10 minutes ago", async () => {
      session({ "GET /keykeeper/two-step-setup": harbor });
      keykeeperPasswordTyped("nora@example.test", "typed-hash");
      jest.advanceTimersByTime(KEYKEEPER_TYPED_PASSWORD_MS - 1);
      const page = setUp();
      await page.ngOnInit();

      expect(page["step"]()).toBe("choose");
      expect(page["haveHash"]()).toBe(true);
    });

    it("asks for one typed 10 minutes ago, or in a page since reloaded", async () => {
      session({ "GET /keykeeper/two-step-setup": harbor });
      keykeeperPasswordTyped("nora@example.test", "typed-hash");
      jest.advanceTimersByTime(KEYKEEPER_TYPED_PASSWORD_MS);
      const page = setUp();
      await page.ngOnInit();
      expect(page["haveHash"]()).toBe(false);

      keykeeperForgetTypedPassword();
      const reloaded = setUp();
      await reloaded.ngOnInit();
      expect(reloaded["haveHash"]()).toBe(false);
    });

    it("goes on into the vault when nothing requires it any more", async () => {
      session({ "GET /keykeeper/two-step-setup": { ...harbor, requiredBy: [] } });
      const page = setUp();
      await page.ngOnInit();

      expect(syncService.fullSync).toHaveBeenCalledWith(true);
      expect(router.navigate).toHaveBeenCalledWith(["/vault"]);
    });

    it("says to sign in again when it's set up already, in another tab, and doesn't go on", async () => {
      session({ "GET /keykeeper/two-step-setup": { ...harbor, qualifying: true } });
      const page = setUp();
      await page.ngOnInit();
      expect(page["step"]()).toBe("problem");
      expect(page["problem"]()).toBe(
        "Two-step login is set up. Sign out, then sign in again with it.",
      );
      expect(page["signedIn"]()).toBe(true);
      expect(router.navigate).not.toHaveBeenCalled();
    });

    it("offers to try again when the server can't be reached, and never says it expired", async () => {
      session({ "GET /keykeeper/two-step-setup": new TypeError("Failed to fetch") });
      const page = setUp();
      await page.ngOnInit();
      expect(page["problem"]()).toBe(PLAIN_ERRORS.offline);
      expect(page["canRetry"]()).toBe(true);

      session({ "GET /keykeeper/two-step-setup": harbor });
      await page["retry"]();
      expect(page["step"]()).toBe("choose");
    });

    it("signs out from there", async () => {
      session({ "GET /keykeeper/two-step-setup": harbor });
      const page = setUp();
      await page.ngOnInit();
      page["signOut"]();
      expect(messageSender.send).toHaveBeenCalledWith("logout");
    });
  });
});
