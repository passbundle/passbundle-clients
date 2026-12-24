// Keykeeper: the sign-in page that asks to sign in with a device, when an
// approval comes (DESIGN.md in the meta repo, "Approving a sign-in from another
// device", "Quantum-safe requests"): one whose key doesn't open here is said,
// nothing of the request is kept, and a new request is offered; and an
// approval is opened only as this page's own request's, never for an id a push
// names. The first test is the review's QS4-R2 test (keykeeper-board,
// audits/2026-12-22-claude-review-qs4.md), with the page's own request id set.
import { TestBed } from "@angular/core/testing";
import { mock } from "jest-mock-extended";
import { of, Subject } from "rxjs";

import { AuthRequestServiceAbstraction } from "@bitwarden/auth/common";
import { AuthenticationStatus } from "@bitwarden/common/auth/enums/authentication-status";
import { AuthRequestResponse } from "@bitwarden/common/auth/models/response/auth-request.response";
import { EnvironmentService } from "@bitwarden/common/platform/abstractions/environment.service";
import { UserKey } from "@bitwarden/common/types/key";
// As the page imports it.
// eslint-disable-next-line no-restricted-imports
import { ToastService } from "@bitwarden/components";

import { AuthRequestApiServiceAbstraction } from "../../common/abstractions/auth-request-api.service";
import { LoginViaAuthRequestCacheService } from "../../common/services/auth-request/default-login-via-auth-request-cache.service";
import { NOT_AN_APPROVAL_THAT_OPENS } from "../../common/services/auth-request/keykeeper-sign-in-approval";

import { LoginViaAuthRequestComponent } from "./login-via-auth-request.component";

function page() {
  const pushed = new Subject<string>();
  const authRequestService = mock<AuthRequestServiceAbstraction>();
  // Set as values, not in mock()'s defaults, which would mock the subject's
  // own methods (pipe, subscribe) so nothing ever reached the page.
  authRequestService.authRequestPushNotification$ = pushed;
  const api = mock<AuthRequestApiServiceAbstraction>();
  api.getAuthResponse.mockResolvedValue(
    new AuthRequestResponse({
      id: "r1",
      key: "4.AAAA",
      requestApproved: true,
      responseDate: "2026-12-22T12:00:00Z",
    }),
  );
  const environmentService = mock<EnvironmentService>();
  environmentService.environment$ = of({ getWebVaultUrl: () => "https://vault.test" } as any);
  const toastService = mock<ToastService>();
  const cache = mock<LoginViaAuthRequestCacheService>();
  // The constructor uses takeUntilDestroyed(), so it needs an injection context.
  const component = TestBed.runInInjectionContext(
    () =>
      new LoginViaAuthRequestComponent(
        mock(),
        mock(),
        mock(),
        api,
        authRequestService,
        mock(),
        mock(),
        mock(),
        environmentService,
        mock(),
        mock(),
        mock(),
        mock(),
        mock(),
        mock(),
        mock(),
        toastService,
        mock(),
        mock(),
        cache,
      ),
  ) as any;
  // As the page stands while its own request, "r1", waits.
  Object.assign(component, {
    email: "dana@example.test",
    accessCode: "ABCDEFGHJKLMNPQRSTUVWXYZa",
    keykeeperRequestId: "r1",
    authStatus: AuthenticationStatus.LoggedOut,
    authRequestKeyPair: { privateKey: new Uint8Array(35), publicKey: undefined },
  });
  return { component, pushed, authRequestService, api, toastService, cache };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

it("an approval whose key doesn't open says so, keeps nothing, and offers a new request", async () => {
  const { component, pushed, authRequestService, toastService, cache } = page();
  authRequestService.decryptPubKeyEncryptedUserKey.mockRejectedValue(
    new Error(NOT_AN_APPROVAL_THAT_OPENS),
  );

  pushed.next("r1");
  await settle();

  expect(toastService.showToast).toHaveBeenCalledWith(
    expect.objectContaining({ variant: "error", message: NOT_AN_APPROVAL_THAT_OPENS }),
  );
  expect(cache.clearCacheLoginView).toHaveBeenCalled();
  expect(component.loading).toBe(false);
  expect(component.showResendNotification).toBe(true);
  // The request's key and access code are gone from the page too.
  expect(component.authRequestKeyPair).toBeUndefined();
  expect(component.accessCode).toBeUndefined();
  expect(component.keykeeperRequestId).toBeUndefined();
});

it("opens an approval only as the page's own request's, whatever a push names", async () => {
  const { component, pushed, authRequestService, api } = page();
  authRequestService.decryptPubKeyEncryptedUserKey.mockResolvedValue({} as UserKey);

  // A push for another request isn't this page's to answer: nothing is read.
  pushed.next("r2");
  await settle();
  expect(api.getAuthResponse).not.toHaveBeenCalled();
  expect(authRequestService.decryptPubKeyEncryptedUserKey).not.toHaveBeenCalled();
  expect(component.loading).toBe(true);

  // Its own: read with its access code, and opened as its own request's.
  pushed.next("r1");
  await settle();
  expect(api.getAuthResponse).toHaveBeenCalledWith("r1", "ABCDEFGHJKLMNPQRSTUVWXYZa");
  expect(authRequestService.decryptPubKeyEncryptedUserKey).toHaveBeenCalledWith(
    "4.AAAA",
    expect.any(Uint8Array),
    "r1",
    "dana@example.test",
  );
});
