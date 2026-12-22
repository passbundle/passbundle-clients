// Keykeeper: the sign-in page's "Forgot your master password?" (DESIGN.md,
// "The recovery code (D47.1)", "Using it", step 1), under the master password
// field: its page with the email in the web vault, the web vault's page in a
// new tab from the extension.

import { FormControl } from "@angular/forms";
import { Router } from "@angular/router";
import { mock } from "jest-mock-extended";
import { BehaviorSubject } from "rxjs";

import { ClientType } from "@bitwarden/common/enums";
import {
  Environment,
  EnvironmentService,
} from "@bitwarden/common/platform/abstractions/environment.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";

import { LoginComponent } from "./login.component";

describe("LoginComponent, Forgot your master password?", () => {
  function page(clientType: ClientType, email: string) {
    const router = mock<Router>();
    router.navigate.mockResolvedValue(true);
    const platformUtilsService = mock<PlatformUtilsService>();
    const env = mock<Environment>();
    env.getWebVaultUrl.mockReturnValue("https://vault.example.test");
    const environmentService = mock<EnvironmentService>();
    environmentService.environment$ = new BehaviorSubject<Environment>(env);
    // Only what the link uses; the page's own setup isn't needed for it.
    const component = Object.assign(Object.create(LoginComponent.prototype), {
      clientType,
      router,
      platformUtilsService,
      environmentService,
      formGroup: { controls: { email: new FormControl(email) } },
    }) as LoginComponent;
    return { component, router, platformUtilsService };
  }

  it("opens its page with the email in the web vault", async () => {
    const { component, router } = page(ClientType.Web, "ana@example.test");

    await (component as any).keykeeperForgotMasterPassword();

    expect(router.navigate).toHaveBeenCalledWith(["/keykeeper-recovery"], {
      queryParams: { email: "ana@example.test" },
    });
  });

  it("opens the web vault's page in a new tab from the extension", async () => {
    const { component, router, platformUtilsService } = page(
      ClientType.Browser,
      "ana@example.test",
    );

    await (component as any).keykeeperForgotMasterPassword();

    expect(platformUtilsService.launchUri).toHaveBeenCalledWith(
      "https://vault.example.test/#/keykeeper-recovery?email=ana%40example.test",
    );
    expect(router.navigate).not.toHaveBeenCalled();
  });
});
