// Keykeeper: the emailed delete link starts a 7-day wait instead of deleting
// (DESIGN.md, "Deleting an account", "By the emailed link"), and its refusals
// are the server's words.

import { ActivatedRoute, Router } from "@angular/router";
import { mock, MockProxy } from "jest-mock-extended";
import { of } from "rxjs";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { VerifyDeleteRecoverRequest } from "@bitwarden/common/models/request/verify-delete-recover.request";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { ToastService } from "@bitwarden/components";

import * as brandMessages from "../../../../../brand/messages.en.json";

import { VerifyRecoverDeleteComponent } from "./verify-recover-delete.component";

const MESSAGES = brandMessages as unknown as Record<string, { message: string }>;
const translate = (key: string) => MESSAGES[key]?.message ?? key;

function serverError(message: string, status: number) {
  return new ErrorResponse(
    {
      message,
      validationErrors: { "": [message] },
      errorModel: { message, object: "error" },
      error: "",
      error_description: "",
      object: "error",
    },
    status,
  );
}

describe("VerifyRecoverDeleteComponent", () => {
  let router: MockProxy<Router>;
  let apiService: MockProxy<ApiService>;
  let toastService: MockProxy<ToastService>;
  let component: VerifyRecoverDeleteComponent;

  beforeEach(() => {
    router = mock<Router>();
    router.navigate.mockResolvedValue(true);
    apiService = mock<ApiService>();
    toastService = mock<ToastService>();
    component = new VerifyRecoverDeleteComponent(
      router,
      apiService,
      { t: translate } as unknown as I18nService,
      {
        queryParams: of({ userId: "user-1", token: "the.jwt.token", email: "ana@example.test" }),
      } as unknown as ActivatedRoute,
      toastService,
    );
    component.ngOnInit();
  });

  it("sends nothing before the person presses the button", () => {
    expect(apiService.postAccountRecoverDeleteToken).not.toHaveBeenCalled();
    expect(apiService.send).not.toHaveBeenCalled();
  });

  it("says the account will be deleted in 7 days, and who can keep it", async () => {
    apiService.postAccountRecoverDeleteToken.mockResolvedValue(undefined);

    await component.submit();

    const request = apiService.postAccountRecoverDeleteToken.mock.calls[0][0];
    expect(request).toBeInstanceOf(VerifyDeleteRecoverRequest);
    expect(request).toEqual(expect.objectContaining({ userId: "user-1", token: "the.jwt.token" }));
    expect(toastService.showToast).toHaveBeenCalledWith({
      variant: "success",
      message:
        "Your account will be deleted in 7 days. Every device you're signed in on, and your email, can keep it until then.",
    });
    expect(toastService.showToast).toHaveBeenCalledTimes(1);
    expect(router.navigate).toHaveBeenCalledWith(["/"]);
  });

  it.each([
    "This link doesn't work any more. Ask for a new one from the sign-in page.",
    "Your account is set to Strict, so it can't be deleted from an email link. Delete it in PassBundle's Settings, with your master password.",
  ])("shows the server's refusal: %s", async (refusal) => {
    apiService.postAccountRecoverDeleteToken.mockRejectedValue(serverError(refusal, 400));

    await component.submit();

    expect(toastService.showToast).toHaveBeenCalledWith({ variant: "error", message: refusal });
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it("shows the server's own words when there were too many requests", async () => {
    apiService.postAccountRecoverDeleteToken.mockRejectedValue(
      new ErrorResponse({ message: "Too many requests" }, 429),
    );

    await component.submit();

    expect(toastService.showToast).toHaveBeenCalledWith({
      variant: "error",
      message: "Too many requests",
    });
  });
});
