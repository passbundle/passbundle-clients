// FIXME: Update this file to be type safe and remove this and next line
// @ts-strict-ignore
import { Component, OnInit, signal } from "@angular/core";
import { FormGroup, ReactiveFormsModule } from "@angular/forms";
import { ActivatedRoute, Router, RouterLink } from "@angular/router";
import { first } from "rxjs/operators";

import { KeykeeperWhoCanHelpComponent } from "@bitwarden/angular/auth/keykeeper/who-can-help.component";
import { JslibModule } from "@bitwarden/angular/jslib.module";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { keykeeperDeleteByEmailLink } from "@bitwarden/common/auth/keykeeper/email-links";
import {
  keykeeperOnlyOwnerDelete,
  keykeeperRecoveryErrorText,
  keykeeperRecoveryWhen,
} from "@bitwarden/common/auth/keykeeper/recovery-request";
import { VerifyDeleteRecoverRequest } from "@bitwarden/common/models/request/verify-delete-recover.request";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import {
  AsyncActionsModule,
  ButtonModule,
  CalloutComponent,
  ToastService,
  TypographyModule,
} from "@bitwarden/components";

// FIXME(https://bitwarden.atlassian.net/browse/CL-764): Migrate to OnPush
// eslint-disable-next-line @angular-eslint/prefer-on-push-component-change-detection
@Component({
  selector: "app-verify-recover-delete",
  templateUrl: "verify-recover-delete.component.html",
  imports: [
    ReactiveFormsModule,
    RouterLink,
    JslibModule,
    AsyncActionsModule,
    ButtonModule,
    CalloutComponent,
    KeykeeperWhoCanHelpComponent,
    TypographyModule,
  ],
})
export class VerifyRecoverDeleteComponent implements OnInit {
  email: string;

  /**
   * Keykeeper: what's said instead of a date to someone whose account stays,
   * because they're an organization's only owner.
   */
  protected readonly keykeeperStays = signal<string | null>(null);

  private userId: string;
  private token: string;
  protected formGroup = new FormGroup({});

  constructor(
    private router: Router,
    private apiService: ApiService,
    private i18nService: I18nService,
    private route: ActivatedRoute,
    private toastService: ToastService,
  ) {}

  ngOnInit() {
    // eslint-disable-next-line rxjs-angular/prefer-takeuntil, rxjs/no-async-subscribe
    this.route.queryParams.pipe(first()).subscribe(async (qParams) => {
      if (qParams.userId != null && qParams.token != null && qParams.email != null) {
        this.userId = qParams.userId;
        this.token = qParams.token;
        this.email = qParams.email;
      } else {
        await this.router.navigate(["/"]);
      }
    });
  }

  submit = async () => {
    const request = new VerifyDeleteRecoverRequest(this.userId, this.token);
    // Keykeeper: the link no longer deletes at once: it starts a 7-day wait
    // that any signed-in device and the email can cancel (DESIGN.md, "Deleting
    // an account", "By the emailed link"), and the answer says when it ends,
    // which the page says. An organization's only owner isn't deleted then, so
    // the page stays, and says that and what they can do instead. Its refusals
    // are the server's words (an ended link, an account set to Strict).
    let endsAt: string | null;
    let onlyOwnerOf: string[];
    try {
      ({ endsAt, onlyOwnerOf } = await keykeeperDeleteByEmailLink(this.apiService, request));
    } catch (e) {
      this.toastService.showToast({ variant: "error", message: keykeeperRecoveryErrorText(e) });
      return;
    }
    const locale = this.i18nService.translationLocale;
    const when = keykeeperRecoveryWhen(endsAt, locale);
    if (onlyOwnerOf.length > 0) {
      const t = (key: string, ...args: string[]) => this.i18nService.t(key, ...args);
      this.keykeeperStays.set(keykeeperOnlyOwnerDelete(onlyOwnerOf, when, t, locale));
      return;
    }
    this.toastService.showToast({
      variant: "success",
      message:
        when == null
          ? this.i18nService.t("keykeeperDeleteByEmailStarted")
          : this.i18nService.t("keykeeperDeleteByEmailStartedOn", when.date, when.time),
    });
    await this.router.navigate(["/"]);
  };
}
