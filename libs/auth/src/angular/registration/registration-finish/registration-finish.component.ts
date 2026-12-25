// FIXME: Update this file to be type safe and remove this and next line
// @ts-strict-ignore
import { CommonModule } from "@angular/common";
import { Component, inject, OnDestroy, OnInit, signal } from "@angular/core";
import { FormControl, ReactiveFormsModule } from "@angular/forms";
import { ActivatedRoute, Params, Router, RouterModule } from "@angular/router";
import { Subject, firstValueFrom, takeUntil } from "rxjs";

import { AuthRoute } from "@bitwarden/angular/auth/constants";
import { getOpenOrgInviteStatusErrorUi } from "@bitwarden/angular/auth/organization-invite";
import { PremiumInterestStateService } from "@bitwarden/angular/billing/services/premium-interest/premium-interest-state.service.abstraction";
import { JslibModule } from "@bitwarden/angular/jslib.module";
import { ExpiredIcon } from "@bitwarden/assets/svg";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { MasterPasswordPolicyOptions } from "@bitwarden/common/admin-console/models/domain/master-password-policy-options";
import { AccountApiService } from "@bitwarden/common/auth/abstractions/account-api.service";
import { DeepLinkRedirectService } from "@bitwarden/common/auth/deep-link-redirect";
import { RegisterVerificationEmailClickedRequest } from "@bitwarden/common/auth/models/request/registration/register-verification-email-clicked.request";
import {
  OpenOrganizationInvite,
  OpenOrgInviteLinkData,
  OrganizationInviteService,
  OpenOrgInviteUnsealError,
  OrganizationInvite,
  OrgInviteKind,
} from "@bitwarden/common/auth/organization-invite";
import { ClientType, HttpStatusCode } from "@bitwarden/common/enums";
import { KeykeeperMasterPasswordRecheck } from "@bitwarden/common/key-management/keykeeper/master-password-recheck";
import { MasterPasswordAccount } from "@bitwarden/common/key-management/keykeeper/master-password-rules";
import { MasterPasswordServiceAbstraction } from "@bitwarden/common/key-management/master-password/abstractions/master-password.service.abstraction";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { ValidationService } from "@bitwarden/common/platform/abstractions/validation.service";
// This import has been flagged as unallowed for this class. It may be involved in a circular dependency loop.
// eslint-disable-next-line no-restricted-imports
import {
  AnonLayoutWrapperDataService,
  ButtonModule,
  FormFieldModule,
  ToastService,
  IconModule,
  TypographyModule,
} from "@bitwarden/components";

import {
  LoginStrategyServiceAbstraction,
  LoginSuccessHandlerService,
  PasswordLoginCredentials,
} from "../../../common";
import {
  InputPasswordComponent,
  InputPasswordFlow,
} from "../../input-password/input-password.component";
import { PasswordInputResult } from "../../input-password/password-input-result";
import { KeykeeperSecondStepHandoff } from "../../two-step/keykeeper-second-step-handoff";
import {
  askAboutInvitation,
  ifForgottenLine,
  KeykeeperInvitation,
  KeykeeperInvitationAnswer,
  SIGN_UP_NAME_MAX,
} from "../keykeeper-invitation";
import {
  KeykeeperRecoveryStepsComponent,
  KeykeeperRecoveryStepsService,
} from "../keykeeper-recovery-steps";
import { signUpNameFor } from "../keykeeper-sign-up-name";

import {
  KeykeeperRegistrationFinishOptions,
  RegistrationFinishService,
} from "./registration-finish.service";

const MarketingInitiative = Object.freeze({
  Premium: "premium",
} as const);

type MarketingInitiative = (typeof MarketingInitiative)[keyof typeof MarketingInitiative];

/**
 * Discriminated render state for `RegistrationFinishComponent`. Exactly one kind is
 * active at a time — the template `@switch (viewState())` renders the matching branch,
 * so mutual exclusion between "form", "spinner", and the error state is enforced by the
 * type rather than by disciplined use of parallel boolean flags.
 *
 * `Error` is the shared terminal-failure state for both the sealed-blob unseal path and
 * the open-org-invite status-endpoint path. The specific title + icon come from
 * `anonLayoutWrapperDataService.setAnonLayoutWrapperData(...)`; the body copy comes from
 * `errorMessageI18nKey()`.
 */
export const RegistrationFinishViewState = Object.freeze({
  Loading: "loading",
  Error: "error",
  PasswordForm: "password-form",
  // Keykeeper: personal sign-up's "If you forget your master password" and recovery code steps.
  RecoverySteps: "recovery-steps",
  // Keykeeper: the server didn't say what the invitation is: Try again, and nothing else.
  KeykeeperNoAnswer: "keykeeper-no-answer",
} as const);
export type RegistrationFinishViewState =
  (typeof RegistrationFinishViewState)[keyof typeof RegistrationFinishViewState];

// FIXME(https://bitwarden.atlassian.net/browse/CL-764): Migrate to OnPush
// eslint-disable-next-line @angular-eslint/prefer-on-push-component-change-detection
@Component({
  selector: "auth-registration-finish",
  templateUrl: "./registration-finish.component.html",
  imports: [
    CommonModule,
    JslibModule,
    RouterModule,
    InputPasswordComponent,
    KeykeeperRecoveryStepsComponent,
    ButtonModule,
    IconModule,
    // Keykeeper: the name an invitation's sign-up asks for.
    ReactiveFormsModule,
    FormFieldModule,
    TypographyModule,
  ],
})
export class RegistrationFinishComponent implements OnInit, OnDestroy {
  private destroy$ = new Subject<void>();

  inputPasswordFlow = InputPasswordFlow.SetInitialPasswordAccountRegistration;
  submitting = false;
  email: string;

  /**
   * Indicates that the user is coming from a marketing page designed to streamline
   * users who intend to setup a premium subscription after registration.
   */
  premiumInterest = false;

  // Note: this token is the email verification token. When it is supplied as a query param,
  // it either comes from the email verification email or, if email verification is disabled server side
  // via global settings, it comes directly from the registration-start component directly.
  // It is not provided when the user is coming from another emailed invite (ex: org invite or enterprise
  // org sponsored free family plan invite).
  emailVerificationToken: string;

  // this token is provided when the user is coming from an emailed invite to
  // setup a free family plan sponsored by an organization but they don't have an account yet.
  orgSponsoredFreeFamilyPlanToken: string;

  // this token is provided when the user is coming from an emailed invite to accept an emergency access invite
  acceptEmergencyAccessInviteToken: string;
  emergencyAccessId: string;

  // This token is provided when the user is coming from an emailed invite to accept a provider invite
  providerInviteToken: string;
  providerUserId: string;

  // Sealed open-org-invite blob carried on the verification-email URL when the registrant
  // reached this flow from an open-org-invite link. Extracted from the URL, unsealed in
  // ngOnInit, then dropped from the URL so page reloads cannot re-fire the single-use
  // crossing. `unsealedOpenOrgInvite` below holds the hydrated result.
  sealedOpenOrgInviteData: string | null = null;

  // Populated on `ngOnInit` when the sealed blob unseals + status-hydrates successfully.
  // Held on the component so `handlePasswordFormSubmit` can reconstruct the direct-landing
  // URL (`/join/:organizationId/:inviteLinkCode?key=<key>`) for the post-login deep-link
  // replay without re-reading state.
  unsealedOpenOrgInvite: OpenOrganizationInvite | null = null;

  // Template access to the view-state kinds so the `@switch` cases below can compare
  // against symbolic references (`RegistrationFinishViewState.Loading`) instead of
  // magic-string literals — same pattern as `LoginComponent` / `LoginUiState`.
  protected readonly RegistrationFinishViewState = RegistrationFinishViewState;

  // Discriminated render state (see {@link RegistrationFinishViewState}). Initial value
  // is `Loading` so the spinner renders while `ngOnInit` runs; the final transition to
  // `PasswordForm` or one of the error kinds happens at the end of `ngOnInit`.
  protected readonly viewState = signal<RegistrationFinishViewState>(
    RegistrationFinishViewState.Loading,
  );

  // Body-message i18n key rendered by the `Error` view state. Empty string is only
  // observable when `viewState()` is not `'error'`, in which case the template never
  // reads this — the mutual exclusion is enforced by the discriminated view state rather
  // than by parallel independent flags.
  protected readonly errorMessageI18nKey = signal<string>("");

  // Narrowed to `go-to-login` — every mapper call here passes `isAuthed: false`, which
  // pins the button. Runtime guard is at the assignment site.
  protected readonly errorButton = signal<{
    kind: "go-to-login";
    labelI18nKey: "goToLogin";
    navigateTo: `/${typeof AuthRoute.Login}`;
  } | null>(null);

  masterPasswordPolicyOptions: MasterPasswordPolicyOptions | null = null;

  /**
   * Keykeeper: whose master password it is, for the rules: the email, and the
   * name typed where signing up started, on this device (keykeeper-sign-up-name).
   */
  protected keykeeperAccount: MasterPasswordAccount | null = null;

  // Keykeeper: where a master password the breach check couldn't reach is
  // marked, to be asked about again at the next unlock.
  private readonly keykeeperRecheck = inject(KeykeeperMasterPasswordRecheck, { optional: true });

  // Keykeeper: holds personal sign-up's recovery code and user key only in
  // memory until the account is made or the person leaves.
  private readonly keykeeperRecoverySteps = inject(KeykeeperRecoveryStepsService, {
    optional: true,
  });
  private readonly keykeeperSecondStepHandoff = inject(KeykeeperSecondStepHandoff, {
    optional: true,
  });
  private readonly keykeeperMasterPasswordService = inject(MasterPasswordServiceAbstraction, {
    optional: true,
  });
  private readonly keykeeperPlatformUtils = inject(PlatformUtilsService, {
    optional: true,
  });
  protected keykeeperPendingPasswordResult: PasswordInputResult | null = null;
  private keykeeperOrgInvitePresent = false;

  // Keykeeper: what the invitation this page finishes is, as the server says
  // of its token (keykeeper-invitation), and what the page asks and says for
  // it: a name, which nothing before this page asked for, and for a business
  // member, who could get them back in if they forget their master password.
  private readonly keykeeperApi = inject(ApiService, { optional: true });
  protected keykeeperInvitation: KeykeeperInvitation | null = null;
  private keykeeperInvitationEnded = false;
  /** The server didn't say, so the page offers to ask again and nothing else. */
  private keykeeperInvitationUnknown = false;
  protected keykeeperAsksName = false;
  protected readonly keykeeperNameMax = SIGN_UP_NAME_MAX;
  protected readonly keykeeperName = new FormControl("", { nonNullable: true });
  protected keykeeperIfForgotten: ReturnType<typeof ifForgottenLine> | null = null;

  constructor(
    private activatedRoute: ActivatedRoute,
    private router: Router,
    private toastService: ToastService,
    private i18nService: I18nService,
    private registrationFinishService: RegistrationFinishService,
    private validationService: ValidationService,
    private accountApiService: AccountApiService,
    private loginStrategyService: LoginStrategyServiceAbstraction,
    private logService: LogService,
    private anonLayoutWrapperDataService: AnonLayoutWrapperDataService,
    private loginSuccessHandlerService: LoginSuccessHandlerService,
    private premiumInterestStateService: PremiumInterestStateService,
    private deepLinkRedirectService: DeepLinkRedirectService,
    private organizationInviteService: OrganizationInviteService,
  ) {}

  async ngOnInit() {
    const qParams = await firstValueFrom(this.activatedRoute.queryParams);
    this.handleQueryParams(qParams);

    // Precondition: hydrate open-org-invite state from the sealed URL blob before dispatch.
    // Runs first so a sealed-data variant doesn't fall through to the plain email-verification
    // path (which would leave invite state empty and skip MP policy enforcement). On failure,
    // a classified error UI is already rendered — bail.
    if (!(await this.tryHydrateOpenInviteFromSealedData())) {
      return;
    }

    // Dispatch: prefer an invite in state (direct or open — `initOrgInviteFlowIfPresent`
    // reads whichever kind is stashed). Otherwise fall through to the qParams-driven
    // email-verification vs. no-verification paths.
    // Keykeeper: in a step of its own, to try again when the server didn't answer.
    await this.keykeeperOpenForm(qParams);
  }

  private async keykeeperOpenForm(qParams: Params): Promise<void> {
    // Keykeeper: what the last try learned, which says nothing of this one:
    // the invitation may be gone since, and then nothing is asked.
    this.keykeeperInvitationUnknown = false;
    const invitePresent = await this.initOrgInviteFlowIfPresent();
    // Keykeeper: until the server has said what the invitation is, nobody
    // chooses a master password: the page couldn't tell whether to offer a way
    // back in, or who else could reset it.
    if (this.keykeeperInvitationUnknown) {
      this.anonLayoutWrapperDataService.setAnonLayoutWrapperData({
        pageTitle: { key: "keykeeperYourInvitation" },
        pageSubtitle: null,
      });
      this.viewState.set(RegistrationFinishViewState.KeykeeperNoAnswer);
      return;
    }
    // Keykeeper: an invitation that ended, or that made its account already,
    // is said here, before anyone chooses a master password for nothing.
    if (await this.keykeeperInvitationIsOver()) {
      return;
    }
    const fromEmailLink = this.arrivedViaEmailVerificationLink(qParams);

    if (!invitePresent && fromEmailLink) {
      await this.initEmailVerificationFlow();
    } else if (!invitePresent) {
      this.initRegistrationWithEmailVerificationDisabledFlow();
    } else if (fromEmailLink) {
      // Invite path + came-from-email link: also ping the verification-click endpoint
      // so the server marks the email verified. The invite-flow branch itself doesn't
      // fire this.
      await this.registerVerificationEmailClicked(this.email, this.emailVerificationToken);
    }

    this.keykeeperAskForName();
    this.viewState.set(RegistrationFinishViewState.PasswordForm);
  }

  /**
   * True when the current render is the aftermath of the user opening a
   * registration-verification email link (URL carries `fromEmail=true` alongside `email`
   * and `token`).
   */
  private arrivedViaEmailVerificationLink(qParams: Params): boolean {
    return qParams.fromEmail === "true" && !!this.email && !!this.emailVerificationToken;
  }

  /**
   * Orchestrates the open-org-invite registration crossing when the URL carries a sealed
   * open org invite blob:
   *   1. Unseal the URL link data from the sealed blob (crypto-only).
   *   2. Freshen the invite via the anonymous status endpoint.
   *   3. On success, persist the hydrated `OpenOrganizationInvite` to invite state
   *   4. On any classified failure, set the matching template signal so the form is
   *      swapped out for an inline error block.
   *
   * Both single-use inputs (the sealed secret in state and the sealed URL blob) are
   * invalidated before any error return so a refresh or back-nav can't retry.
   *
   * @returns `true` when the caller should continue (nothing to hydrate, or hydration
   *   succeeded); `false` when a classified failure UI has been rendered and the caller
   *   must short-circuit.
   */
  private async tryHydrateOpenInviteFromSealedData(): Promise<boolean> {
    if (this.sealedOpenOrgInviteData == null || !this.email) {
      return true;
    }
    const unsealResult = await this.organizationInviteService.unsealOpenOrgInvite(
      this.email,
      this.sealedOpenOrgInviteData,
    );
    // Both single-use — invalidate before any early return so refresh/back-nav can't retry.
    await this.organizationInviteService.clearSealedOpenOrgInviteSecret(this.email);
    await this.stripSealedOpenOrgInviteDataFromUrl();

    if (unsealResult.kind !== "ok") {
      this.logOpenOrgInviteUnsealError(unsealResult);
      this.showSealedOpenOrgInviteDecryptionFailed();
      return false;
    }

    const linkData: OpenOrgInviteLinkData = unsealResult.invite;
    const statusResult = await this.organizationInviteService.getOpenOrgInviteStatus(
      linkData.organizationId,
      linkData.inviteLinkCode,
    );

    if (statusResult.kind !== "ok") {
      if (statusResult.kind === "unexpected") {
        this.logService.error(
          `RegistrationFinishComponent: open-org-invite status fetch failed: ${statusResult.errorMessage}`,
        );
      }
      const statusErrorUi = getOpenOrgInviteStatusErrorUi(statusResult.kind, false);
      this.anonLayoutWrapperDataService.setAnonLayoutWrapperData(statusErrorUi.anonLayoutData);
      this.errorMessageI18nKey.set(statusErrorUi.bodyMessageI18nKey);
      // Runtime guard on the narrowed signal: `isAuthed: false` above pins the mapper's
      // button to `go-to-login`. Any other kind here signals a mapper contract change
      // and gets logged + skipped rather than crashing the error render.
      if (statusErrorUi.button.kind === "go-to-login") {
        this.errorButton.set(statusErrorUi.button);
      } else {
        this.logService.error(
          `RegistrationFinishComponent: unexpected mapper button kind '${statusErrorUi.button.kind}' — expected 'go-to-login'.`,
        );
      }
      this.viewState.set(RegistrationFinishViewState.Error);
      return false;
    }

    const invite = OpenOrganizationInvite.fromLinkDataAndStatus(linkData, statusResult.status);
    await this.organizationInviteService.setOrganizationInvite(invite);
    this.unsealedOpenOrgInvite = invite;
    return true;
  }

  private logOpenOrgInviteUnsealError(result: OpenOrgInviteUnsealError): void {
    switch (result.kind) {
      case "secret-miss":
        this.logService.warning(
          "RegistrationFinishComponent: no HighEntropySecret stored for email during open-org-invite handoff.",
        );
        return;
      case "crypto-failure":
        this.logService.error(
          "RegistrationFinishComponent: SDK crypto failure unsealing open-org-invite.",
        );
        return;
      case "unexpected":
        this.logService.error(
          `RegistrationFinishComponent: unexpected open-org-invite unseal failure: ${result.errorMessage}`,
        );
        return;
    }
  }

  private async stripSealedOpenOrgInviteDataFromUrl(): Promise<void> {
    // `queryParamsHandling: 'merge'` + null-valued key removes only the sealed blob,
    // leaving `email`, `token`, and `fromEmail` intact so post-refresh routing still
    // works. `replaceUrl: true` avoids growing the history stack.
    await this.router.navigate([], {
      relativeTo: this.activatedRoute,
      queryParams: { sealedOpenOrgInviteData: null },
      queryParamsHandling: "merge",
      replaceUrl: true,
    });
  }

  private showSealedOpenOrgInviteDecryptionFailed(): void {
    this.anonLayoutWrapperDataService.setAnonLayoutWrapperData({
      pageTitle: { key: "registrationSealedOpenOrgInviteDecryptionFailedTitle" },
      pageIcon: ExpiredIcon, // TODO: discuss clarity of this icon + consider renaming it
    });
    this.errorMessageI18nKey.set("registrationSealedOpenOrgInviteDecryptionFailedMessage");
    this.errorButton.set({
      kind: "go-to-login",
      labelI18nKey: "goToLogin",
      navigateTo: `/${AuthRoute.Login}`,
    });
    this.viewState.set(RegistrationFinishViewState.Error);
  }

  protected async onErrorButtonClick(): Promise<void> {
    const button = this.errorButton();
    if (button == null) {
      return;
    }
    await this.router.navigate([button.navigateTo]);
  }

  private handleQueryParams(qParams: Params) {
    if (qParams.email != null && qParams.email.indexOf("@") > -1) {
      this.email = qParams.email;
      this.keykeeperAccount = { email: this.email, name: signUpNameFor(this.email) };
    }

    if (qParams.token != null) {
      this.emailVerificationToken = qParams.token;
    }

    if (qParams.orgSponsoredFreeFamilyPlanToken != null) {
      this.orgSponsoredFreeFamilyPlanToken = qParams.orgSponsoredFreeFamilyPlanToken;
    }

    if (qParams.acceptEmergencyAccessInviteToken != null && qParams.emergencyAccessId) {
      this.acceptEmergencyAccessInviteToken = qParams.acceptEmergencyAccessInviteToken;
      this.emergencyAccessId = qParams.emergencyAccessId;
    }

    if (qParams.providerInviteToken != null && qParams.providerUserId != null) {
      this.providerInviteToken = qParams.providerInviteToken;
      this.providerUserId = qParams.providerUserId;
    }

    if (qParams.fromMarketing != null && qParams.fromMarketing === MarketingInitiative.Premium) {
      this.premiumInterest = true;
    }

    if (qParams.sealedOpenOrgInviteData != null && qParams.sealedOpenOrgInviteData !== "") {
      this.sealedOpenOrgInviteData = qParams.sealedOpenOrgInviteData;
    }
  }

  private async initOrgInviteFlowIfPresent(): Promise<boolean> {
    const orgInvite = await this.keykeeperOwnInvite();
    if (orgInvite == null) {
      this.keykeeperOrgInvitePresent = false;
      return false;
    }
    this.keykeeperOrgInvitePresent = true;

    // Keykeeper: the operator's invitation is to an account, not an
    // organization, so it has no policies and words of its own.
    await this.keykeeperAskAbout(orgInvite);
    if (this.keykeeperInvitationUnknown) {
      return true;
    }
    if (this.keykeeperInvitation?.kind === "server") {
      this.anonLayoutWrapperDataService.setAnonLayoutWrapperData(this.keykeeperPageTitles());
      return true;
    }

    this.masterPasswordPolicyOptions =
      (await this.organizationInviteService.getMasterPasswordPolicyOptionsForInvite(orgInvite)) ??
      null;

    this.anonLayoutWrapperDataService.setAnonLayoutWrapperData({
      pageTitle: {
        key: "joinOrganizationName",
        placeholders: [orgInvite.organizationName],
      },
      pageSubtitle: {
        key: "finishJoiningThisOrganizationBySettingAMasterPassword",
      },
    });
    return true;
  }

  /**
   * Keykeeper: personal sign-ups show "If you forget your master password"
   * before the account is made. Organization invitations (direct or open) and
   * MSP provider invitations are business sign-ups; emergency access and a
   * sponsored family plan are personal (DESIGN.md, "Strict: no way back (D54)").
   * So are the operator's invitation and a family's, which the server tells
   * from the token it signed (keykeeper-invitation).
   */
  private async isKeykeeperPersonalSignUp(): Promise<boolean> {
    if (this.keykeeperInvitation != null) {
      return this.keykeeperInvitation.recoverySteps;
    }
    if (
      this.providerInviteToken ||
      this.keykeeperOrgInvitePresent ||
      this.unsealedOpenOrgInvite != null
    ) {
      return false;
    }
    const orgInvite = await this.organizationInviteService.getOrganizationInvite();
    return orgInvite == null;
  }

  async handlePasswordFormSubmit(passwordInputResult: PasswordInputResult) {
    // Keykeeper: for a personal sign-up, pause before making the account and
    // show step A ("If you forget your master password").
    if (await this.isKeykeeperPersonalSignUp()) {
      this.keykeeperPendingPasswordResult = passwordInputResult;
      this.anonLayoutWrapperDataService.setAnonLayoutWrapperData({
        pageTitle: null,
        pageSubtitle: null,
        hidePageIcon: true,
        maxWidth: "4xl",
      });
      this.viewState.set(RegistrationFinishViewState.RecoverySteps);
      return;
    }

    await this.finishAccountRegistration(passwordInputResult);
  }

  // Keykeeper: Back from step A returns to the master password form with what
  // was typed kept in the hidden form component.
  handleKeykeeperRecoveryBack(): void {
    this.keykeeperPendingPasswordResult = null;
    this.keykeeperRecoverySteps?.discardPreparedCode();
    this.anonLayoutWrapperDataService.setAnonLayoutWrapperData({
      ...this.keykeeperPageTitles(),
      hidePageIcon: false,
      maxWidth: "md",
    });
    this.viewState.set(RegistrationFinishViewState.PasswordForm);
  }

  // Keykeeper: once Strict is confirmed or the recovery code's two words check
  // out, create the account with that choice.
  async handleKeykeeperRecoveryComplete(
    keykeeper: KeykeeperRegistrationFinishOptions,
  ): Promise<void> {
    const passwordInputResult = this.keykeeperPendingPasswordResult;
    if (passwordInputResult == null) {
      return;
    }
    await this.finishAccountRegistration(passwordInputResult, keykeeper);
  }

  private async finishAccountRegistration(
    passwordInputResult: PasswordInputResult,
    keykeeper?: KeykeeperRegistrationFinishOptions,
  ) {
    this.submitting = true;
    const keykeeperName = this.keykeeperTypedName();
    try {
      if (keykeeperName != null) {
        await this.registrationFinishService.finishRegistration(
          this.email,
          passwordInputResult,
          this.emailVerificationToken,
          this.orgSponsoredFreeFamilyPlanToken,
          this.acceptEmergencyAccessInviteToken,
          this.emergencyAccessId,
          this.providerInviteToken,
          this.providerUserId,
          undefined,
          keykeeper,
          keykeeperName,
        );
      } else if (keykeeper != null) {
        await this.registrationFinishService.finishRegistration(
          this.email,
          passwordInputResult,
          this.emailVerificationToken,
          this.orgSponsoredFreeFamilyPlanToken,
          this.acceptEmergencyAccessInviteToken,
          this.emergencyAccessId,
          this.providerInviteToken,
          this.providerUserId,
          undefined,
          keykeeper,
        );
      } else {
        await this.registrationFinishService.finishRegistration(
          this.email,
          passwordInputResult,
          this.emailVerificationToken,
          this.orgSponsoredFreeFamilyPlanToken,
          this.acceptEmergencyAccessInviteToken,
          this.emergencyAccessId,
          this.providerInviteToken,
          this.providerUserId,
        );
      }
    } catch (e) {
      const error = e?.message === "Expired token." ? this.i18nService.t("inviteAcceptFailed") : e;

      this.validationService.showError(error);
      this.submitting = false;
      return;
    }

    // Keykeeper: drop the pending master password result, user key, and
    // recovery code from memory as soon as the account is made.
    this.keykeeperPendingPasswordResult = null;
    this.keykeeperRecoverySteps?.discardPreparedCode();

    // Keykeeper: the account is there. Its master password couldn't be checked
    // against leaked passwords as it was set, so its first sign-in here with
    // it asks again (KeykeeperMasterPasswordRecheck), the one below or a later
    // one if this doesn't go through. Kept in memory at once; its write to the
    // disk never holds up signing in.
    if (passwordInputResult.keykeeperBreachUnchecked === true) {
      void this.keykeeperRecheck?.newAccountUnchecked(this.email);
    }

    // Keykeeper: the operator's invitation is used up: there's no
    // organization to join with it once they're signed in.
    if (this.keykeeperInvitation?.kind === "server") {
      await this.organizationInviteService.clearOrganizationInvite();
    }

    // Show acct created toast
    this.toastService.showToast({
      variant: "success",
      title: null,
      message: this.i18nService.t("newAccountCreated2"),
    });

    // login with the new account
    try {
      const credentials = new PasswordLoginCredentials(this.email, passwordInputResult.newPassword);

      // Persist before login so the deep-link guard on `/vault` replays this once auth
      // completes — pipes the redirect through 2FA, set-initial-password, and any other
      // intermediate auth stops without threading state through each.
      if (this.unsealedOpenOrgInvite != null) {
        const { organizationId, inviteLinkCode, inviteKey } = this.unsealedOpenOrgInvite;
        await this.deepLinkRedirectService.persistPostLoginRedirectUrl(
          `/join/${encodeURIComponent(organizationId)}/${encodeURIComponent(inviteLinkCode)}?key=${encodeURIComponent(inviteKey)}`,
        );
      }

      const authenticationResult = await this.loginStrategyService.logIn(credentials);

      // 2FA is reachable on a freshly-created account when the joining org enables email 2FA
      // at account creation via policy (direct-invite path). The deep-link persistence above
      // handles the open-org-invite path: `/2fa` completes to `/vault`, firing the guard replay.
      if (authenticationResult?.requiresTwoFactor) {
        await this.router.navigate(["/2fa"]);
        return;
      }

      await this.loginSuccessHandlerService.run(
        authenticationResult.userId,
        authenticationResult.masterPassword ?? null,
      );

      if (this.premiumInterest) {
        await this.premiumInterestStateService.setPremiumInterest(
          authenticationResult.userId,
          true,
        );
      }

      // Keykeeper: just signed up, in this tab: the web vault offers to bring
      // passwords over first (apps/web keykeeper/import/setup-import).
      try {
        sessionStorage.setItem("keykeeper.setupImport", "1");
      } catch {
        // No session storage: the vault opens as usual.
      }

      // Keykeeper: a personal sign-up goes to "Add a second step" next, handing
      // over only the master password's server hash and whether Strict was
      // chosen in memory; an organization or provider invitation goes straight
      // to the vault (DESIGN.md, "Two-step login at sign-up (D47.2)").
      const clientType = this.keykeeperPlatformUtils?.getClientType();
      if (keykeeper != null && clientType !== ClientType.Desktop) {
        const strict = "strict" in keykeeper && keykeeper.strict === true;
        let masterPasswordHash: string | null = null;
        if (
          clientType !== ClientType.Browser &&
          this.keykeeperMasterPasswordService != null &&
          passwordInputResult.kdfConfig != null &&
          passwordInputResult.salt
        ) {
          const authData =
            await this.keykeeperMasterPasswordService.makeMasterPasswordAuthenticationData(
              passwordInputResult.newPassword,
              passwordInputResult.kdfConfig,
              passwordInputResult.salt,
            );
          masterPasswordHash = authData?.masterPasswordAuthenticationHash ?? null;
        }
        this.keykeeperSecondStepHandoff?.set({
          userId: authenticationResult.userId,
          masterPasswordHash,
          strict,
        });
        await this.router.navigate(["/keykeeper/second-step"]);
      } else {
        await this.router.navigate(["/vault"]);
      }
    } catch (e) {
      // If login errors, redirect to login page per product. Don't show error
      this.logService.error("Error logging in after registration: ", e.message);
      await this.router.navigate(["/login"], { queryParams: { email: this.email } });
    }
    this.submitting = false;
  }

  /**
   * Keykeeper: the invitation kept on this device, if it's for this sign-up.
   * One for another address (someone else's, opened here before and never
   * finished) is forgotten: the server takes no address but its own with it.
   */
  private async keykeeperOwnInvite(): Promise<OrganizationInvite | null> {
    const invite = await this.organizationInviteService.getOrganizationInvite();
    if (
      invite?.kind === OrgInviteKind.Direct &&
      this.email &&
      invite.email?.trim().toLowerCase() !== this.email.trim().toLowerCase()
    ) {
      await this.organizationInviteService.clearOrganizationInvite();
      return null;
    }
    return invite;
  }

  private async keykeeperAskAbout(invite: OrganizationInvite): Promise<void> {
    if (invite.kind !== OrgInviteKind.Direct) {
      return;
    }
    const answer: KeykeeperInvitationAnswer =
      this.keykeeperApi == null
        ? { state: "unknown" }
        : await askAboutInvitation(this.keykeeperApi, invite.token);
    if (answer.state === "ended") {
      this.keykeeperInvitationEnded = true;
      return;
    }
    if (answer.state === "unknown") {
      this.keykeeperInvitationUnknown = true;
      return;
    }
    this.keykeeperInvitation = answer.invitation;
    if (!answer.invitation.recoverySteps) {
      this.keykeeperIfForgotten = ifForgottenLine(answer.invitation);
    }
  }

  /** Try again, after the server didn't say what the invitation is. */
  protected async keykeeperTryAgain(): Promise<void> {
    this.viewState.set(RegistrationFinishViewState.Loading);
    await this.keykeeperOpenForm(await firstValueFrom(this.activatedRoute.queryParams));
  }

  /** Whether there's nothing to sign up for here: said, or sent to sign in. */
  private async keykeeperInvitationIsOver(): Promise<boolean> {
    if (this.keykeeperInvitation?.hasAccount) {
      // An organization's stays, for its policies, until they've joined.
      if (this.keykeeperInvitation.kind === "server") {
        await this.organizationInviteService.clearOrganizationInvite();
      }
      await this.router.navigate(["/login"], { queryParams: { email: this.email } });
      return true;
    }
    if (!this.keykeeperInvitationEnded) {
      return false;
    }
    await this.organizationInviteService.clearOrganizationInvite();
    this.anonLayoutWrapperDataService.setAnonLayoutWrapperData({
      pageTitle: { key: "keykeeperInvitationEndedTitle" },
      pageSubtitle: null,
      pageIcon: ExpiredIcon,
    });
    this.errorMessageI18nKey.set("keykeeperInvitationEnded");
    this.errorButton.set({
      kind: "go-to-login",
      labelI18nKey: "goToLogin",
      navigateTo: `/${AuthRoute.Login}`,
    });
    this.viewState.set(RegistrationFinishViewState.Error);
    return true;
  }

  /** The master password form's title and subtitle, there and on coming Back to it. */
  private keykeeperPageTitles() {
    const invitation = this.keykeeperInvitation;
    if (invitation?.kind === "server") {
      return {
        pageTitle: { key: "keykeeperYourInvitationTo", placeholders: [invitation.from] },
        pageSubtitle: { key: "keykeeperYourInvitationSubtitle", placeholders: [invitation.email] },
      };
    }
    if (invitation != null) {
      return {
        pageTitle: { key: "joinOrganizationName", placeholders: [invitation.from] },
        pageSubtitle: { key: "finishJoiningThisOrganizationBySettingAMasterPassword" },
      };
    }
    return {
      pageTitle: { key: "setAStrongPassword" },
      pageSubtitle: { key: "finishCreatingYourAccountBySettingAPassword" },
    };
  }

  /**
   * Keykeeper: asks for a name, optional, where nothing before this page did:
   * an emailed invitation, an organization's, the operator's, or a legacy
   * contact's, comes straight here. It counts for the master password rules
   * too, as the sign-up form's does.
   */
  private keykeeperAskForName(): void {
    this.keykeeperAsksName =
      this.emailVerificationToken == null &&
      (this.keykeeperOrgInvitePresent || this.acceptEmergencyAccessInviteToken != null);
    if (this.keykeeperAsksName) {
      this.keykeeperName.valueChanges.pipe(takeUntil(this.destroy$)).subscribe(() => {
        this.keykeeperAccount = {
          email: this.email,
          name: this.keykeeperTypedName() ?? signUpNameFor(this.email),
        };
      });
    }
  }

  private keykeeperTypedName(): string | undefined {
    const name = this.keykeeperName.value.trim();
    return this.keykeeperAsksName && name !== "" ? name : undefined;
  }

  private setDefaultPageTitleAndSubtitle() {
    this.anonLayoutWrapperDataService.setAnonLayoutWrapperData({
      pageTitle: {
        key: "setAStrongPassword",
      },
      pageSubtitle: {
        key: "finishCreatingYourAccountBySettingAPassword",
      },
    });
  }

  private async initEmailVerificationFlow() {
    this.setDefaultPageTitleAndSubtitle();
    await this.registerVerificationEmailClicked(this.email, this.emailVerificationToken);
  }

  private async registerVerificationEmailClicked(email: string, emailVerificationToken: string) {
    const request = new RegisterVerificationEmailClickedRequest(email, emailVerificationToken);
    try {
      const result = await this.accountApiService.registerVerificationEmailClicked(request);

      if (result == null) {
        this.toastService.showToast({
          title: null,
          message: this.i18nService.t("emailVerifiedV2"),
          variant: "success",
        });
      }
    } catch (e) {
      await this.handleRegisterVerificationEmailClickedError(e);
    }
  }

  private async handleRegisterVerificationEmailClickedError(e: unknown) {
    if (e instanceof ErrorResponse) {
      const errorResponse = e as ErrorResponse;
      switch (errorResponse.statusCode) {
        case HttpStatusCode.BadRequest: {
          if (errorResponse.message.includes("Expired link")) {
            await this.router.navigate(["/signup-link-expired"]);
          } else {
            this.validationService.showError(errorResponse);
          }

          break;
        }
        default:
          this.validationService.showError(errorResponse);
          break;
      }
    } else {
      this.validationService.showError(e);
    }
  }

  private initRegistrationWithEmailVerificationDisabledFlow() {
    this.setDefaultPageTitleAndSubtitle();
  }

  ngOnDestroy(): void {
    this.keykeeperPendingPasswordResult = null;
    this.keykeeperRecoverySteps?.discardPreparedCode();
    this.destroy$.next();
    this.destroy$.complete();
  }
}
