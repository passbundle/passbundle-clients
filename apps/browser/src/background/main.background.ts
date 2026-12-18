// FIXME: Update this file to be type safe and remove this and next line
// @ts-strict-ignore
import "core-js/proposals/explicit-resource-management";

import {
  EMPTY,
  NEVER,
  Observable,
  combineLatest,
  concatMap,
  concat,
  distinctUntilChanged,
  filter,
  firstValueFrom,
  from,
  map,
  merge,
  of,
  switchMap,
  timeout,
} from "rxjs";

import {
  CollectionEncryptionService,
  CollectionService,
  DefaultCollectionAdminService,
  DefaultCollectionEncryptionService,
  DefaultCollectionService,
  DefaultOrganizationUserApiService,
  DefaultOrganizationUserService,
  KeykeeperJoinChecks,
  KeykeeperMspRequests,
  KeykeeperMspWork,
  KeykeeperRecoveryAtUnlock,
  KeykeeperScriptCopies,
  KeykeeperScriptRefresher,
  KeykeeperTemplateSender,
  OrganizationUserApiService,
  OrganizationUserService,
} from "@bitwarden/admin-console/common";
import {
  AuthRequestApiServiceAbstraction,
  AuthRequestService,
  AuthRequestServiceAbstraction,
  DefaultAuthRequestApiService,
  DefaultLogoutService,
  InternalUserDecryptionOptionsServiceAbstraction,
  LoginEmailServiceAbstraction,
  DefaultLoginStrategyCacheService,
  DefaultLoginStrategySessionTimeoutService,
  LogoutReason,
  UserDecryptionOptionsService,
} from "@bitwarden/auth/common";
import {
  AutomaticUserConfirmationService,
  DefaultAutomaticUserConfirmationService,
} from "@bitwarden/auto-confirm";
import { ApiService as ApiServiceAbstraction } from "@bitwarden/common/abstractions/api.service";
import { AuditService as AuditServiceAbstraction } from "@bitwarden/common/abstractions/audit.service";
import { InternalOrganizationServiceAbstraction } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { InternalNewPolicyService } from "@bitwarden/common/admin-console/abstractions/policy/new-policy.service";
import { PolicyApiServiceAbstraction } from "@bitwarden/common/admin-console/abstractions/policy/policy-api.service.abstraction";
import { InternalPolicyService as InternalPolicyServiceAbstraction } from "@bitwarden/common/admin-console/abstractions/policy/policy.service.abstraction";
import { ProviderService as ProviderServiceAbstraction } from "@bitwarden/common/admin-console/abstractions/provider.service";
import { OrganizationUserStatusType } from "@bitwarden/common/admin-console/enums";
import { DefaultOrganizationService } from "@bitwarden/common/admin-console/services/organization/default-organization.service";
import { DefaultNewPolicyService } from "@bitwarden/common/admin-console/services/policy/default-new-policy.service";
import { DefaultPolicyService } from "@bitwarden/common/admin-console/services/policy/default-policy.service";
import { PolicyApiService } from "@bitwarden/common/admin-console/services/policy/policy-api.service";
import { ProviderService } from "@bitwarden/common/admin-console/services/provider.service";
import { AccountService as AccountServiceAbstraction } from "@bitwarden/common/auth/abstractions/account.service";
import { AuthRequestAnsweringService } from "@bitwarden/common/auth/abstractions/auth-request-answering/auth-request-answering.service.abstraction";
import { AuthService as AuthServiceAbstraction } from "@bitwarden/common/auth/abstractions/auth.service";
import { AvatarService as AvatarServiceAbstraction } from "@bitwarden/common/auth/abstractions/avatar.service";
import { DevicesServiceAbstraction } from "@bitwarden/common/auth/abstractions/devices/devices.service.abstraction";
import { DevicesApiServiceAbstraction } from "@bitwarden/common/auth/abstractions/devices-api.service.abstraction";
import { SsoLoginServiceAbstraction } from "@bitwarden/common/auth/abstractions/sso-login.service.abstraction";
import { TokenService as TokenServiceAbstraction } from "@bitwarden/common/auth/abstractions/token.service";
import { UserVerificationApiServiceAbstraction } from "@bitwarden/common/auth/abstractions/user-verification/user-verification-api.service.abstraction";
import { UserVerificationService as UserVerificationServiceAbstraction } from "@bitwarden/common/auth/abstractions/user-verification/user-verification.service.abstraction";
import { AuthServerNotificationTags } from "@bitwarden/common/auth/enums/auth-server-notification-tags";
import { AuthenticationStatus } from "@bitwarden/common/auth/enums/authentication-status";
import { AccountServiceImplementation } from "@bitwarden/common/auth/services/account.service";
import { PendingAuthRequestsStateService } from "@bitwarden/common/auth/services/auth-request-answering/pending-auth-requests.state";
import { AuthService } from "@bitwarden/common/auth/services/auth.service";
import { AvatarService } from "@bitwarden/common/auth/services/avatar.service";
import { DefaultActiveUserAccessor } from "@bitwarden/common/auth/services/default-active-user.accessor";
import { DevicesServiceImplementation } from "@bitwarden/common/auth/services/devices/devices.service.implementation";
import { DevicesApiServiceImplementation } from "@bitwarden/common/auth/services/devices-api.service.implementation";
import { SsoLoginService } from "@bitwarden/common/auth/services/sso-login/sso-login.service";
import { TokenService } from "@bitwarden/common/auth/services/token.service";
import { UserVerificationApiService } from "@bitwarden/common/auth/services/user-verification/user-verification-api.service";
import { UserVerificationService } from "@bitwarden/common/auth/services/user-verification/user-verification.service";
import {
  AutofillSettingsService,
  AutofillSettingsServiceAbstraction,
} from "@bitwarden/common/autofill/services/autofill-settings.service";
import {
  BadgeSettingsService,
  BadgeSettingsServiceAbstraction,
} from "@bitwarden/common/autofill/services/badge-settings.service";
import {
  DefaultDomainSettingsService,
  DomainSettingsService,
} from "@bitwarden/common/autofill/services/domain-settings.service";
import {
  UserNotificationSettingsService,
  UserNotificationSettingsServiceAbstraction,
} from "@bitwarden/common/autofill/services/user-notification-settings.service";
import { isUrlInList } from "@bitwarden/common/autofill/utils";
import { BillingAccountProfileStateService } from "@bitwarden/common/billing/abstractions/account/billing-account-profile-state.service";
import { DefaultBillingAccountProfileStateService } from "@bitwarden/common/billing/services/account/billing-account-profile-state.service";
import {
  EventUploadService as EventUploadServiceAbstraction,
  EventCollectionService as EventCollectionServiceAbstraction,
  EventType,
} from "@bitwarden/common/dirt/event-logs";
import { EventCollectionService } from "@bitwarden/common/dirt/event-logs/services/event-collection.service";
import { EventUploadService } from "@bitwarden/common/dirt/event-logs/services/event-upload.service";
import {
  KeykeeperOwnHealthReporter,
  KeykeeperOwnHealthWatch,
} from "@bitwarden/common/dirt/keykeeper/own-health";
import { PhishingDetectionSettingsServiceAbstraction } from "@bitwarden/common/dirt/services/abstractions/phishing-detection-settings.service.abstraction";
import { HibpApiService } from "@bitwarden/common/dirt/services/hibp-api.service";
import { PhishingDetectionSettingsService } from "@bitwarden/common/dirt/services/phishing-detection/phishing-detection-settings.service";
import { ClientType } from "@bitwarden/common/enums";
import { AccountCryptographicStateService } from "@bitwarden/common/key-management/account-cryptography/account-cryptographic-state.service";
import { DefaultAccountCryptographicStateService } from "@bitwarden/common/key-management/account-cryptography/default-account-cryptographic-state.service";
import { DeviceTrustServiceAbstraction } from "@bitwarden/common/key-management/device-trust/abstractions/device-trust.service.abstraction";
import { DeviceTrustService } from "@bitwarden/common/key-management/device-trust/services/device-trust.service.implementation";
import { KeyConnectorService as KeyConnectorServiceAbstraction } from "@bitwarden/common/key-management/key-connector/abstractions/key-connector.service";
import { KeyConnectorService } from "@bitwarden/common/key-management/key-connector/services/key-connector.service";
import { MasterPasswordUnlockService } from "@bitwarden/common/key-management/master-password/abstractions/master-password-unlock.service";
import { InternalMasterPasswordServiceAbstraction } from "@bitwarden/common/key-management/master-password/abstractions/master-password.service.abstraction";
import { DefaultMasterPasswordUnlockService } from "@bitwarden/common/key-management/master-password/services/default-master-password-unlock.service";
import { MasterPasswordService } from "@bitwarden/common/key-management/master-password/services/master-password.service";
import { PinServiceAbstraction } from "@bitwarden/common/key-management/pin/pin.service.abstraction";
import { PinService } from "@bitwarden/common/key-management/pin/pin.service.implementation";
import { ProcessReloadServiceAbstraction } from "@bitwarden/common/key-management/process-reload";
import {
  SharedUnlockPeerService,
  SharedUnlockSettingsService,
  DefaultSharedUnlockSettingsService,
} from "@bitwarden/common/key-management/shared-unlock";
import { DefaultSharedUnlockPeerService } from "@bitwarden/common/key-management/shared-unlock/default-shared-unlock-peer.service";
import { V2UpgradeTokenStateService } from "@bitwarden/common/key-management/upgrade-token/abstractions/v2-upgrade-token-state.service.abstraction";
import { DefaultV2UpgradeTokenStateService } from "@bitwarden/common/key-management/upgrade-token/services/default-v2-upgrade-token-state.service";
import {
  DefaultVaultTimeoutSettingsService,
  VaultTimeoutSettingsService,
  VaultTimeoutStringType,
} from "@bitwarden/common/key-management/vault-timeout";
import {
  AnimationControlService,
  DefaultAnimationControlService,
} from "@bitwarden/common/platform/abstractions/animation-control.service";
import { AppIdService as AppIdServiceAbstraction } from "@bitwarden/common/platform/abstractions/app-id.service";
import { AvailableRegionsService } from "@bitwarden/common/platform/abstractions/available-regions.service";
import { ConfigApiServiceAbstraction } from "@bitwarden/common/platform/abstractions/config/config-api.service.abstraction";
import { ConfigService } from "@bitwarden/common/platform/abstractions/config/config.service";
import { RegionConfig } from "@bitwarden/common/platform/abstractions/environment.service";
import { Fido2ActiveRequestManager as Fido2ActiveRequestManagerAbstraction } from "@bitwarden/common/platform/abstractions/fido2/fido2-active-request-manager.abstraction";
import { Fido2AuthenticatorService as Fido2AuthenticatorServiceAbstraction } from "@bitwarden/common/platform/abstractions/fido2/fido2-authenticator.service.abstraction";
import { Fido2ClientService as Fido2ClientServiceAbstraction } from "@bitwarden/common/platform/abstractions/fido2/fido2-client.service.abstraction";
import { Fido2UserInterfaceService as Fido2UserInterfaceServiceAbstraction } from "@bitwarden/common/platform/abstractions/fido2/fido2-user-interface.service.abstraction";
import { FileUploadService as FileUploadServiceAbstraction } from "@bitwarden/common/platform/abstractions/file-upload/file-upload.service";
import { GovModeService } from "@bitwarden/common/platform/abstractions/gov-mode.service";
import { I18nService as I18nServiceAbstraction } from "@bitwarden/common/platform/abstractions/i18n.service";
import { LogService as LogServiceAbstraction } from "@bitwarden/common/platform/abstractions/log.service";
import { PlatformUtilsService as PlatformUtilsServiceAbstraction } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { RegisterSdkService } from "@bitwarden/common/platform/abstractions/sdk/register-sdk.service";
import { SdkLoadService } from "@bitwarden/common/platform/abstractions/sdk/sdk-load.service";
import { SdkService } from "@bitwarden/common/platform/abstractions/sdk/sdk.service";
import { StateService as StateServiceAbstraction } from "@bitwarden/common/platform/abstractions/state.service";
import {
  AbstractStorageService,
  ObservableStorageService,
} from "@bitwarden/common/platform/abstractions/storage.service";
import { SystemService as SystemServiceAbstraction } from "@bitwarden/common/platform/abstractions/system.service";
import { ActionsService } from "@bitwarden/common/platform/actions/actions-service";
import { IpcService } from "@bitwarden/common/platform/ipc";
import {
  IntraprocessMessageSender,
  MessageListener,
  MessageSender,
} from "@bitwarden/common/platform/messaging";
import { ServerNotificationsService } from "@bitwarden/common/platform/server-notifications";
// eslint-disable-next-line no-restricted-imports -- Needed for service creation
import {
  DefaultServerNotificationsService,
  SignalRConnectionService,
  UnsupportedWebPushConnectionService,
  WebPushNotificationsApiService,
  WorkerWebPushConnectionService,
} from "@bitwarden/common/platform/server-notifications/internal";
import { AppIdService } from "@bitwarden/common/platform/services/app-id.service";
import { ConfigApiService } from "@bitwarden/common/platform/services/config/config-api.service";
import { DefaultConfigService } from "@bitwarden/common/platform/services/config/default-config.service";
import { ConsoleLogService } from "@bitwarden/common/platform/services/console-log.service";
import { ContainerService } from "@bitwarden/common/platform/services/container.service";
import { DefaultAvailableRegionsService } from "@bitwarden/common/platform/services/default-available-regions.service";
import { DefaultGovModeService } from "@bitwarden/common/platform/services/default-gov-mode.service";
import { Fido2ActiveRequestManager } from "@bitwarden/common/platform/services/fido2/fido2-active-request-manager";
import { Fido2AuthenticatorService } from "@bitwarden/common/platform/services/fido2/fido2-authenticator.service";
import { Fido2ClientService } from "@bitwarden/common/platform/services/fido2/fido2-client.service";
import { FileUploadService } from "@bitwarden/common/platform/services/file-upload/file-upload.service";
import { MigrationBuilderService } from "@bitwarden/common/platform/services/migration-builder.service";
import { MigrationRunner } from "@bitwarden/common/platform/services/migration-runner";
import { DefaultSdkClientFactory } from "@bitwarden/common/platform/services/sdk/default-sdk-client-factory";
import { DefaultSdkService } from "@bitwarden/common/platform/services/sdk/default-sdk.service";
import { NoopSdkClientFactory } from "@bitwarden/common/platform/services/sdk/noop-sdk-client-factory";
import { DefaultRegisterSdkService } from "@bitwarden/common/platform/services/sdk/register-sdk.service";
import { SystemService } from "@bitwarden/common/platform/services/system.service";
import { PrimarySecondaryStorageService } from "@bitwarden/common/platform/storage/primary-secondary-storage.service";
import { WindowStorageService } from "@bitwarden/common/platform/storage/window-storage.service";
import { SyncService } from "@bitwarden/common/platform/sync";
// eslint-disable-next-line no-restricted-imports -- Needed for service creation
import { DefaultSyncService } from "@bitwarden/common/platform/sync/internal";
import { SystemNotificationsService } from "@bitwarden/common/platform/system-notifications/";
import { SystemNotificationEvent } from "@bitwarden/common/platform/system-notifications/system-notifications.service";
import { UnsupportedSystemNotificationsService } from "@bitwarden/common/platform/system-notifications/unsupported-system-notifications.service";
import { DefaultThemeStateService } from "@bitwarden/common/platform/theming/theme-state.service";
import { ApiService } from "@bitwarden/common/services/api.service";
import { AuditService } from "@bitwarden/common/services/audit.service";
import { KeyServiceLegacyEncryptorProvider } from "@bitwarden/common/tools/cryptography/key-service-legacy-encryptor-provider";
import { buildExtensionRegistry } from "@bitwarden/common/tools/extension/factory";
import {
  PasswordStrengthService,
  PasswordStrengthServiceAbstraction,
} from "@bitwarden/common/tools/password-strength";
import { createSystemServiceProvider } from "@bitwarden/common/tools/providers";
import { SendApiServiceSelector } from "@bitwarden/common/tools/send/services/send-api-service.selector";
import { SendApiService } from "@bitwarden/common/tools/send/services/send-api.service";
import { SendApiService as SendApiServiceAbstraction } from "@bitwarden/common/tools/send/services/send-api.service.abstraction";
import { SendDecryptionService } from "@bitwarden/common/tools/send/services/send-decryption.service";
import { SendSdkApiService } from "@bitwarden/common/tools/send/services/send-sdk-api.service";
import { SendStateProvider } from "@bitwarden/common/tools/send/services/send-state.provider";
import { SendService } from "@bitwarden/common/tools/send/services/send.service";
import { InternalSendService as InternalSendServiceAbstraction } from "@bitwarden/common/tools/send/services/send.service.abstraction";
import { UserId } from "@bitwarden/common/types/guid";
import { ChangeLoginPasswordService } from "@bitwarden/common/vault/abstractions/change-login-password.service";
import { CipherEncryptionService } from "@bitwarden/common/vault/abstractions/cipher-encryption.service";
import { CipherSdkService } from "@bitwarden/common/vault/abstractions/cipher-sdk.service";
import { CipherService as CipherServiceAbstraction } from "@bitwarden/common/vault/abstractions/cipher.service";
import { CipherFileUploadService as CipherFileUploadServiceAbstraction } from "@bitwarden/common/vault/abstractions/file-upload/cipher-file-upload.service";
import { FolderApiServiceAbstraction } from "@bitwarden/common/vault/abstractions/folder/folder-api.service.abstraction";
import { InternalFolderService as InternalFolderServiceAbstraction } from "@bitwarden/common/vault/abstractions/folder/folder.service.abstraction";
import { SearchService as SearchServiceAbstraction } from "@bitwarden/common/vault/abstractions/search.service";
import { TotpService as TotpServiceAbstraction } from "@bitwarden/common/vault/abstractions/totp.service";
import { VaultSettingsService as VaultSettingsServiceAbstraction } from "@bitwarden/common/vault/abstractions/vault-settings/vault-settings.service";
import { CipherRepromptType, ExtensionPageUrls } from "@bitwarden/common/vault/enums";
import { allowedIn } from "@bitwarden/common/vault/keykeeper/password-change";
import { SIGN_IN_CHECKS, withSignInCheck } from "@bitwarden/common/vault/keykeeper/sign-in-check";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import {
  DefaultEndUserNotificationService,
  EndUserNotificationService,
} from "@bitwarden/common/vault/notifications";
import {
  CipherAuthorizationService,
  DefaultCipherAuthorizationService,
} from "@bitwarden/common/vault/services/cipher-authorization.service";
import { DefaultCipherSdkService } from "@bitwarden/common/vault/services/cipher-sdk.service";
import { CipherService } from "@bitwarden/common/vault/services/cipher.service";
import { DefaultChangeLoginPasswordService } from "@bitwarden/common/vault/services/default-change-login-password.service";
import { DefaultCipherEncryptionService } from "@bitwarden/common/vault/services/default-cipher-encryption.service";
import { CipherFileUploadService } from "@bitwarden/common/vault/services/file-upload/cipher-file-upload.service";
import { FolderApiService } from "@bitwarden/common/vault/services/folder/folder-api.service";
import { FolderService } from "@bitwarden/common/vault/services/folder/folder.service";
import { RestrictedItemTypesService } from "@bitwarden/common/vault/services/restricted-item-types.service";
import { SearchService } from "@bitwarden/common/vault/services/search.service";
import { TotpService } from "@bitwarden/common/vault/services/totp.service";
import { VaultSettingsService } from "@bitwarden/common/vault/services/vault-settings/vault-settings.service";
import { DefaultTaskService, TaskService } from "@bitwarden/common/vault/tasks";
import {
  KeykeeperGeneratorSettingsSync,
  createCredentialGeneratorService,
  createRandomizer,
  CredentialGeneratorService,
  forSiteRules,
  Type,
} from "@bitwarden/generator-core";
import {
  GeneratorHistoryService,
  LocalGeneratorHistoryService,
} from "@bitwarden/generator-history";
import {
  legacyPasswordGenerationServiceFactory,
  legacyUsernameGenerationServiceFactory,
  PasswordGenerationServiceAbstraction,
  UsernameGenerationServiceAbstraction,
} from "@bitwarden/generator-legacy";
import {
  DefaultImportMetadataService,
  ImportApiService,
  ImportApiServiceAbstraction,
  ImportMetadataServiceAbstraction,
  ImportService,
  ImportServiceAbstraction,
} from "@bitwarden/importer-core";
import {
  BiometricStateService,
  DefaultBiometricStateService,
  DefaultKdfConfigService,
  DefaultKeyService,
  KdfConfigService,
  KeyService as KeyServiceAbstraction,
} from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import {
  CryptoFunctionService as CryptoFunctionServiceAbstraction,
  DefaultKeyGenerationService,
  DefaultLegacyCompatKeyService,
  EncryptService,
  EncryptServiceImplementation,
  KeyGenerationService,
  LegacyCompatKeyService as LegacyCompatKeyServiceAbstraction,
  WebCryptoFunctionService,
} from "@bitwarden/legacy-crypto";
import { FlightRecorderLogRecorder } from "@bitwarden/logging";
import {
  DefaultManagedSettingsService,
  DevManagedSettingsService,
  ManagedSettingsService,
} from "@bitwarden/managed-settings";
import { BackgroundSyncService } from "@bitwarden/platform/background-sync";
import { FlightRecorderClient } from "@bitwarden/sdk-internal";
import {
  ActiveUserStateProvider,
  DerivedStateProvider,
  GlobalStateProvider,
  SingleUserStateProvider,
  StateEventRunnerService,
  StateProvider,
} from "@bitwarden/state";
import {
  DefaultActiveUserStateProvider,
  DefaultGlobalStateProvider,
  DefaultSingleUserStateProvider,
  DefaultStateEventRegistrarService,
  DefaultStateEventRunnerService,
  DefaultStateProvider,
  DefaultStateService,
  InlineDerivedStateProvider,
} from "@bitwarden/state-internal";
import { AutoUnlockService, DefaultAutoUnlockService, LockService } from "@bitwarden/unlock";
import {
  IndividualVaultExportService,
  IndividualVaultExportServiceAbstraction,
  OrganizationVaultExportService,
  OrganizationVaultExportServiceAbstraction,
  DefaultVaultExportApiService,
  VaultExportApiService,
  VaultExportService,
  VaultExportServiceAbstraction,
} from "@bitwarden/vault-export-core";

import { ExtensionAuthRequestAnsweringService } from "../auth/services/auth-request-answering/extension-auth-request-answering.service";
import { AuthStatusBadgeUpdaterService } from "../auth/services/auth-status-badge-updater.service";
import { ExtensionLockService } from "../auth/services/extension-lock.service";
import { AutofillOrchestrator } from "../autofill/background/abstractions/autofill-orchestrator";
import { OverlayNotificationsBackground as OverlayNotificationsBackgroundInterface } from "../autofill/background/abstractions/overlay-notifications.background";
import {
  OverlayBackground as OverlayBackgroundInterface,
  PasswordGenerateRequestSource,
} from "../autofill/background/abstractions/overlay.background";
import { AutoSubmitLoginBackground } from "../autofill/background/auto-submit-login.background";
import { DefaultAutofillOrchestrator } from "../autofill/background/autofill-orchestrator";
import ContextMenusBackground from "../autofill/background/context-menus.background";
import NotificationBackground from "../autofill/background/notification.background";
import { OverlayNotificationsBackground } from "../autofill/background/overlay-notifications.background";
import { OverlayBackground } from "../autofill/background/overlay.background";
import TabsBackground from "../autofill/background/tabs.background";
import WebRequestBackground from "../autofill/background/web-request.background";
import { CipherContextMenuHandler } from "../autofill/browser/cipher-context-menu-handler";
import { ContextMenuClickedHandler } from "../autofill/browser/context-menu-clicked-handler";
import { MainContextMenuHandler } from "../autofill/browser/main-context-menu-handler";
import { DefaultPasswordManagerPromptStateAccessor } from "../autofill/default-password-manager-prompt-state.accessor";
import { Fido2Background as Fido2BackgroundAbstraction } from "../autofill/fido2/background/abstractions/fido2.background";
import { Fido2Background } from "../autofill/fido2/background/fido2.background";
import { PermissionsPolicyBackground } from "../autofill/fido2/background/permissions-policy/permissions-policy.background";
import { passkeyAskAgain } from "../autofill/fido2/keykeeper/passkey-ask-again";
import {
  BrowserFido2ParentWindowReference,
  BrowserFido2UserInterfaceService,
} from "../autofill/fido2/services/browser-fido2-user-interface.service";
import {
  accountOrgs$,
  chromePrivacySwitches,
  KeykeeperBrowserAutofillSwitches,
  localStateStore,
} from "../autofill/keykeeper/browser-autofill-switches";
import { keykeeperFillPicker as fillPickerHooks } from "../autofill/keykeeper/fill-field-menu";
import {
  keykeeperSiteFixes as siteFixHooks,
  keykeeperSiteNeverFill as siteNeverFillHooks,
  keykeeperSiteRules as siteRuleHooks,
} from "../autofill/keykeeper/fill-rules";
import { KeykeeperOpenAndFill } from "../autofill/keykeeper/open-and-fill";
import {
  PASSWORD_CHANGE_BATCH_PAGE,
  PASSWORD_CHANGE_SCRIPT,
  PASSWORD_CHANGE_WALK_PAGE,
} from "../autofill/keykeeper/password-change/password-change-messages";
import { KeykeeperPasswordChange } from "../autofill/keykeeper/password-change/password-change.background";
import { SIGN_IN_CHECK_PAGE } from "../autofill/keykeeper/sign-in-check/sign-in-check-messages";
import { KeykeeperSignInCheck } from "../autofill/keykeeper/sign-in-check/sign-in-check.background";
import { KeykeeperSiteFixes } from "../autofill/keykeeper/site-fixes";
import { KeykeeperSiteNeverFill } from "../autofill/keykeeper/site-never-fill";
import { KeykeeperSiteRules } from "../autofill/keykeeper/site-rules";
import { AutofillLifecycleService } from "../autofill/services/abstractions/autofill-lifecycle.service";
import { AutofillService as AutofillServiceAbstraction } from "../autofill/services/abstractions/autofill.service";
import { AutofillBadgeUpdaterService } from "../autofill/services/autofill-badge-updater.service";
import { DefaultAutofillLifecycleService } from "../autofill/services/autofill-lifecycle.service";
import { AutofillTriageService } from "../autofill/services/autofill-triage.service";
import AutofillService from "../autofill/services/autofill.service";
import { ClipboardNotificationBadgeUpdaterService } from "../autofill/services/clipboard-notification-badge-updater.service";
import { InlineMenuFieldQualificationService } from "../autofill/services/inline-menu-field-qualification.service";
import { TargetingRulesDataService } from "../autofill/services/targeting-rules-data.service";
import { WebmapperDraftService } from "../autofill/services/webmapper-draft.service";
import { shouldAutoCopyTotp } from "../autofill/types/fill-result";
import { trackGeneratedCredential } from "../autofill/utils/credential-history-utils";
import { SafariApp } from "../browser/safariApp";
import { PhishingDataService } from "../dirt/phishing-detection/services/phishing-data.service";
import { PhishingDetectionService } from "../dirt/phishing-detection/services/phishing-detection.service";
import { BackgroundBrowserBiometricsService } from "../key-management/biometrics/background-browser-biometrics.service";
import { BrowserProcessReloadService } from "../key-management/browser-process-reload.service";
import { BrowserSessionTimeoutTypeService } from "../key-management/session-timeout/services/browser-session-timeout-type.service";
import { BackgroundUnlockService } from "../key-management/unlock/background-unlock.service";
import VaultTimeoutService from "../key-management/vault-timeout/vault-timeout.service";
import { KeykeeperAgentBiometrics } from "../keykeeper/agent-biometrics";
import { KeykeeperDevReload } from "../keykeeper/dev-reload";
import { KeykeeperEnrollment } from "../keykeeper/enrollment";
import { KeykeeperExpirationReminders } from "../keykeeper/expiration-reminders";
import { startMspWork } from "../keykeeper/msp-work";
import { extensionRecoveryAtUnlock } from "../keykeeper/recovery-at-unlock";
import { BrowserActionsService } from "../platform/actions/browser-actions.service";
import { DefaultBadgeBrowserApi } from "../platform/badge/badge-browser-api";
import { BadgeService } from "../platform/badge/badge.service";
import { BrowserApi } from "../platform/browser/browser-api";
import BrowserPopupUtils from "../platform/browser/browser-popup-utils";
import { devFlagEnabled, devFlagValue, flagEnabled } from "../platform/flags";
import { IpcBackgroundService } from "../platform/ipc/ipc-background.service";
import { IpcContentScriptManagerService } from "../platform/ipc/ipc-content-script-manager.service";
/* eslint-disable no-restricted-imports */
import { ChromeMessageSender } from "../platform/messaging/chrome-message.sender";
/* eslint-enable no-restricted-imports */
import { OffscreenDocumentService } from "../platform/offscreen-document/abstractions/offscreen-document";
import { DefaultOffscreenDocumentService } from "../platform/offscreen-document/offscreen-document.service";
import { BrowserTaskSchedulerService } from "../platform/services/abstractions/browser-task-scheduler.service";
import { BrowserEnvironmentService } from "../platform/services/browser-environment.service";
import BrowserInitialInstallService from "../platform/services/browser-initial-install.service";
import BrowserLocalStorageService from "../platform/services/browser-local-storage.service";
import { BrowserManagedConfigReader } from "../platform/services/browser-managed-config-reader";
import BrowserMemoryStorageService from "../platform/services/browser-memory-storage.service";
import { BrowserScriptInjectorService } from "../platform/services/browser-script-injector.service";
import I18nService from "../platform/services/i18n.service";
import { LocalBackedSessionStorageService } from "../platform/services/local-backed-session-storage.service";
import { BackgroundPlatformUtilsService } from "../platform/services/platform-utils/background-platform-utils.service";
import { BrowserPlatformUtilsService } from "../platform/services/platform-utils/browser-platform-utils.service";
import { PopupRouterCacheBackgroundService } from "../platform/services/popup-router-cache-background.service";
import { PopupViewCacheBackgroundService } from "../platform/services/popup-view-cache-background.service";
import { BrowserSdkLoadService } from "../platform/services/sdk/browser-sdk-load.service";
import { BackgroundTaskSchedulerService } from "../platform/services/task-scheduler/background-task-scheduler.service";
import { BackgroundMemoryStorageService } from "../platform/storage/background-memory-storage.service";
import { BrowserStorageServiceProvider } from "../platform/storage/browser-storage-service.provider";
import { OffscreenStorageService } from "../platform/storage/offscreen-storage.service";
import { SyncServiceListener } from "../platform/sync/sync-service.listener";
import {
  BrowserSystemNotificationService,
  isNotificationsSupported,
} from "../platform/system-notifications/browser-system-notification.service";
import { fromChromeRuntimeMessaging } from "../platform/utils/from-chrome-runtime-messaging";
import { AtRiskCipherBadgeUpdaterService } from "../vault/services/at-risk-cipher-badge-updater.service";

import CommandsBackground from "./commands.background";
import IdleBackground from "./idle.background";
import { NativeMessagingBackground } from "./nativeMessaging.background";
import RuntimeBackground from "./runtime.background";

export default class MainBackground {
  messagingService: MessageSender;
  storageService: BrowserLocalStorageService;
  secureStorageService: AbstractStorageService;
  memoryStorageService: AbstractStorageService;
  memoryStorageForStateProviders: AbstractStorageService & ObservableStorageService;
  largeObjectMemoryStorageForStateProviders: AbstractStorageService & ObservableStorageService;
  i18nService: I18nServiceAbstraction;
  platformUtilsService: PlatformUtilsServiceAbstraction;
  logService: LogServiceAbstraction;
  keyGenerationService: KeyGenerationService;
  keyService: KeyServiceAbstraction;
  legacyCompatKeyService: LegacyCompatKeyServiceAbstraction;
  cryptoFunctionService: CryptoFunctionServiceAbstraction;
  masterPasswordService: InternalMasterPasswordServiceAbstraction;
  masterPasswordUnlockService: MasterPasswordUnlockService;
  tokenService: TokenServiceAbstraction;
  appIdService: AppIdServiceAbstraction;
  apiService: ApiServiceAbstraction;
  hibpApiService: HibpApiService;
  environmentService: BrowserEnvironmentService;
  cipherSdkService: CipherSdkService;
  cipherService: CipherServiceAbstraction;
  folderService: InternalFolderServiceAbstraction;
  userDecryptionOptionsService: InternalUserDecryptionOptionsServiceAbstraction;
  collectionService: CollectionService;
  lockService: LockService;
  vaultTimeoutService?: VaultTimeoutService;
  vaultTimeoutSettingsService: VaultTimeoutSettingsService;
  passwordGenerationService: PasswordGenerationServiceAbstraction;
  credentialGeneratorService: CredentialGeneratorService;
  generatorHistoryService: GeneratorHistoryService;
  syncService: SyncService;
  passwordStrengthService: PasswordStrengthServiceAbstraction;
  totpService: TotpServiceAbstraction;
  autofillLifecycleService: AutofillLifecycleService;
  autofillService: AutofillServiceAbstraction;
  autofillOrchestrator: AutofillOrchestrator;
  containerService: ContainerService;
  auditService: AuditServiceAbstraction;
  authService: AuthServiceAbstraction;
  loginEmailService: LoginEmailServiceAbstraction;
  importApiService: ImportApiServiceAbstraction;
  importMetadataService: ImportMetadataServiceAbstraction;
  importService: ImportServiceAbstraction;
  exportApiService: VaultExportApiService;
  exportService: VaultExportServiceAbstraction;
  searchService: SearchServiceAbstraction;
  serverNotificationsService: ServerNotificationsService;
  systemNotificationService: SystemNotificationsService;
  actionsService: ActionsService;
  authRequestAnsweringService: AuthRequestAnsweringService;
  stateService: StateServiceAbstraction;
  userNotificationSettingsService: UserNotificationSettingsServiceAbstraction;
  autofillSettingsService: AutofillSettingsServiceAbstraction;
  badgeSettingsService: BadgeSettingsServiceAbstraction;
  domainSettingsService: DomainSettingsService;
  systemService: SystemServiceAbstraction;
  processReloadService: ProcessReloadServiceAbstraction;
  eventCollectionService: EventCollectionServiceAbstraction;
  eventUploadService: EventUploadServiceAbstraction;
  policyService: InternalPolicyServiceAbstraction;
  newPolicyService: InternalNewPolicyService;
  sendService: InternalSendServiceAbstraction;
  sendStateProvider: SendStateProvider;
  fileUploadService: FileUploadServiceAbstraction;
  cipherFileUploadService: CipherFileUploadServiceAbstraction;
  organizationService: InternalOrganizationServiceAbstraction;
  providerService: ProviderServiceAbstraction;
  keyConnectorService: KeyConnectorServiceAbstraction;
  userVerificationService: UserVerificationServiceAbstraction;
  usernameGenerationService: UsernameGenerationServiceAbstraction;
  encryptService: EncryptService;
  folderApiService: FolderApiServiceAbstraction;
  policyApiService: PolicyApiServiceAbstraction;
  sendApiService: SendApiServiceAbstraction;
  sendDecryptionService: SendDecryptionService;
  userVerificationApiService: UserVerificationApiServiceAbstraction;
  fido2UserInterfaceService: Fido2UserInterfaceServiceAbstraction<BrowserFido2ParentWindowReference>;
  fido2AuthenticatorService: Fido2AuthenticatorServiceAbstraction<BrowserFido2ParentWindowReference>;
  fido2ActiveRequestManager: Fido2ActiveRequestManagerAbstraction;
  fido2ClientService: Fido2ClientServiceAbstraction<BrowserFido2ParentWindowReference>;
  avatarService: AvatarServiceAbstraction;
  mainContextMenuHandler: MainContextMenuHandler;
  cipherContextMenuHandler: CipherContextMenuHandler;
  configService: ConfigService;
  availableRegionsService: AvailableRegionsService;
  govModeService: GovModeService;
  configApiService: ConfigApiServiceAbstraction;
  devicesApiService: DevicesApiServiceAbstraction;
  devicesService: DevicesServiceAbstraction;
  deviceTrustService: DeviceTrustServiceAbstraction;
  authRequestService: AuthRequestServiceAbstraction;
  authRequestApiService: AuthRequestApiServiceAbstraction;
  accountService: AccountServiceAbstraction;
  globalStateProvider: GlobalStateProvider;
  pinService: PinServiceAbstraction;
  singleUserStateProvider: SingleUserStateProvider;
  activeUserStateProvider: ActiveUserStateProvider;
  derivedStateProvider: DerivedStateProvider;
  stateProvider: StateProvider;
  migrationRunner: MigrationRunner;
  taskSchedulerService: BrowserTaskSchedulerService;
  fido2Background: Fido2BackgroundAbstraction;
  individualVaultExportService: IndividualVaultExportServiceAbstraction;
  organizationVaultExportService: OrganizationVaultExportServiceAbstraction;
  vaultSettingsService: VaultSettingsServiceAbstraction;
  pendingAuthRequestStateService: PendingAuthRequestsStateService;
  biometricStateService: BiometricStateService;
  biometricsService: BackgroundBrowserBiometricsService;
  stateEventRunnerService: StateEventRunnerService;
  ssoLoginService: SsoLoginServiceAbstraction;
  billingAccountProfileStateService: BillingAccountProfileStateService;
  // `#` rather than `private` because this instance is assigned to `self.bitwardenMain`, where
  // an erased annotation would leave the channel ambient
  readonly #intraprocessMessageSender: IntraprocessMessageSender;
  // Retained because `OverlayBackground` is constructed lazily, outside this constructor's scope.
  // `private` suffices here: a listener only reads, so reaching it grants no way to publish.
  private messageListener: MessageListener;
  scriptInjectorService: BrowserScriptInjectorService;
  kdfConfigService: KdfConfigService;
  offscreenDocumentService: OffscreenDocumentService;
  syncServiceListener: SyncServiceListener;
  browserInitialInstallService: BrowserInitialInstallService;
  defaultPasswordManagerPromptStateAccessor: DefaultPasswordManagerPromptStateAccessor;
  backgroundSyncService: BackgroundSyncService;
  accountCryptographicStateService: AccountCryptographicStateService;
  v2UpgradeTokenStateService: V2UpgradeTokenStateService;

  webPushConnectionService: WorkerWebPushConnectionService | UnsupportedWebPushConnectionService;
  animationControlService: AnimationControlService;
  themeStateService: DefaultThemeStateService;
  autoSubmitLoginBackground: AutoSubmitLoginBackground;
  sdkService: SdkService;
  registerSdkService: RegisterSdkService;
  sdkLoadService: SdkLoadService;
  managedSettingsService: ManagedSettingsService;
  private managedConfigReader?: BrowserManagedConfigReader;
  cipherAuthorizationService: CipherAuthorizationService;
  endUserNotificationService: EndUserNotificationService;
  inlineMenuFieldQualificationService: InlineMenuFieldQualificationService;
  autofillTriageService: AutofillTriageService;
  taskService: TaskService;
  cipherEncryptionService: CipherEncryptionService;
  collectionEncryptionService: CollectionEncryptionService;
  private restrictedItemTypesService: RestrictedItemTypesService;

  ipcContentScriptManagerService: IpcContentScriptManagerService;
  ipcService: IpcService;
  sharedUnlockPeerService: SharedUnlockPeerService;
  sharedUnlockSettingsService: SharedUnlockSettingsService;
  unlockService: BackgroundUnlockService;
  autoUnlockService: AutoUnlockService;

  badgeService: BadgeService;
  authStatusBadgeUpdaterService: AuthStatusBadgeUpdaterService;
  autofillBadgeUpdaterService: AutofillBadgeUpdaterService;
  clipboardNotificationBadgeUpdaterService: ClipboardNotificationBadgeUpdaterService;
  atRiskCipherUpdaterService: AtRiskCipherBadgeUpdaterService;

  changeLoginPasswordService: ChangeLoginPasswordService;

  onUpdatedRan: boolean;
  onReplacedRan: boolean;
  organizationUserService: OrganizationUserService;
  organizationUserApiService: OrganizationUserApiService;
  autoConfirmService: AutomaticUserConfirmationService;

  private commandsBackground: CommandsBackground;
  private contextMenusBackground: ContextMenusBackground;
  private idleBackground: IdleBackground;
  private notificationBackground: NotificationBackground;
  private overlayBackground: OverlayBackgroundInterface;
  private overlayNotificationsBackground: OverlayNotificationsBackgroundInterface;
  // Keykeeper
  keykeeperExpirationReminders: KeykeeperExpirationReminders;
  keykeeperSiteFixes: KeykeeperSiteFixes;
  keykeeperSiteRules: KeykeeperSiteRules;
  keykeeperSiteNeverFill: KeykeeperSiteNeverFill;
  keykeeperEnrollment: KeykeeperEnrollment;
  keykeeperMspWork: KeykeeperMspWork;
  keykeeperRecoveryAtUnlock: KeykeeperRecoveryAtUnlock;
  keykeeperAgentBiometrics: KeykeeperAgentBiometrics;
  keykeeperOpenAndFill: KeykeeperOpenAndFill;
  keykeeperPasswordChange: KeykeeperPasswordChange;
  keykeeperSignInCheck: KeykeeperSignInCheck;
  private runtimeBackground: RuntimeBackground;
  private tabsBackground: TabsBackground;
  private webRequestBackground: WebRequestBackground;

  private syncTimeout: any;
  private nativeMessagingBackground: NativeMessagingBackground;

  private popupViewCacheBackgroundService: PopupViewCacheBackgroundService;
  private popupRouterCacheBackgroundService: PopupRouterCacheBackgroundService;

  targetingRulesDataService: TargetingRulesDataService;

  // DIRT
  private phishingDataService: PhishingDataService;
  private phishingDetectionSettingsService: PhishingDetectionSettingsServiceAbstraction;
  private phishingDetectionService: PhishingDetectionService;

  constructor() {
    // Downstream services receive this callback and invoke it directly instead of
    // going through LogoutService, so the log line that lives in DefaultLogoutService
    // is mirrored here to cover this path.
    const logoutCallback = async (logoutReason: LogoutReason, userId?: UserId) => {
      this.logService.info("Logging out user %s for reason: %s", userId, logoutReason);
      await this.logout(logoutReason, userId);
    };

    const runtimeNativeMessagingBackground = () => this.nativeMessagingBackground;

    const refreshAccessTokenErrorCallback = () => {
      // Send toast to popup
      this.messagingService.send("showToast", {
        type: "error",
        title: this.i18nService.t("errorRefreshingAccessToken"),
        message: this.i18nService.t("errorRefreshingAccessTokenDesc"),
      });
    };

    const isDev = process.env.ENV === "development";
    this.logService = new ConsoleLogService(
      isDev,
      null,
      new FlightRecorderLogRecorder(SdkLoadService.Ready.then(() => new FlightRecorderClient())),
    );
    this.cryptoFunctionService = new WebCryptoFunctionService(self);
    this.keyGenerationService = new DefaultKeyGenerationService(this.cryptoFunctionService);
    this.storageService = new BrowserLocalStorageService(this.logService);

    this.#intraprocessMessageSender = new IntraprocessMessageSender();

    this.messagingService = MessageSender.combine(
      this.#intraprocessMessageSender,
      new ChromeMessageSender(this.logService),
    );

    this.messageListener = new MessageListener(
      this.#intraprocessMessageSender.messages$({ external$: fromChromeRuntimeMessaging() }),
    );

    this.offscreenDocumentService = new DefaultOffscreenDocumentService(this.logService);

    this.platformUtilsService = new BackgroundPlatformUtilsService(
      this.messagingService,
      (clipboardValue, clearMs) => this.clearClipboard(clipboardValue, clearMs),
      self,
      this.offscreenDocumentService,
    );

    this.secureStorageService = this.storageService; // secure storage is not supported in browsers, so we use local storage and warn users when it is used

    if (BrowserApi.isManifestVersion(3)) {
      // manifest v3 can reuse the same storage. They are split for v2 due to lacking a good sync mechanism, which isn't true for v3
      this.memoryStorageForStateProviders = new BrowserMemoryStorageService(); // mv3 stores to storage.session
      this.memoryStorageService = this.memoryStorageForStateProviders;
    } else {
      this.memoryStorageForStateProviders = new BackgroundMemoryStorageService(this.logService); // mv2 stores to memory
      this.memoryStorageService = this.memoryStorageForStateProviders;
    }

    this.encryptService = new EncryptServiceImplementation(
      this.cryptoFunctionService,
      this.logService,
      true,
    );

    if (BrowserApi.isManifestVersion(3)) {
      this.largeObjectMemoryStorageForStateProviders = new LocalBackedSessionStorageService(
        new BrowserMemoryStorageService(),
        this.storageService,
        this.keyGenerationService,
        this.encryptService,
        this.platformUtilsService,
        this.logService,
      );
    } else {
      // mv2 stores to the same location
      this.largeObjectMemoryStorageForStateProviders = this.memoryStorageForStateProviders;
    }

    const localStorageStorageService = BrowserApi.isManifestVersion(3)
      ? new OffscreenStorageService(this.offscreenDocumentService)
      : new WindowStorageService(self.localStorage);

    const storageServiceProvider = new BrowserStorageServiceProvider(
      this.storageService,
      this.memoryStorageForStateProviders,
      this.largeObjectMemoryStorageForStateProviders,
      new PrimarySecondaryStorageService(this.storageService, localStorageStorageService),
    );

    this.globalStateProvider = new DefaultGlobalStateProvider(
      storageServiceProvider,
      this.logService,
    );

    const stateEventRegistrarService = new DefaultStateEventRegistrarService(
      this.globalStateProvider,
      storageServiceProvider,
    );

    this.stateEventRunnerService = new DefaultStateEventRunnerService(
      this.globalStateProvider,
      storageServiceProvider,
    );

    this.singleUserStateProvider = new DefaultSingleUserStateProvider(
      storageServiceProvider,
      stateEventRegistrarService,
      this.logService,
    );
    this.accountService = new AccountServiceImplementation(
      this.messagingService,
      this.logService,
      this.globalStateProvider,
      this.singleUserStateProvider,
    );
    const activeUserAccessor = new DefaultActiveUserAccessor(this.accountService);
    this.activeUserStateProvider = new DefaultActiveUserStateProvider(
      activeUserAccessor,
      this.singleUserStateProvider,
    );
    this.derivedStateProvider = new InlineDerivedStateProvider();
    this.stateProvider = new DefaultStateProvider(
      this.activeUserStateProvider,
      this.singleUserStateProvider,
      this.globalStateProvider,
      this.derivedStateProvider,
    );

    this.taskSchedulerService = new BackgroundTaskSchedulerService(
      this.logService,
      this.stateProvider,
    );

    this.accountCryptographicStateService = new DefaultAccountCryptographicStateService(
      this.stateProvider,
    );

    this.v2UpgradeTokenStateService = new DefaultV2UpgradeTokenStateService(this.stateProvider);

    this.backgroundSyncService = new BackgroundSyncService(this.taskSchedulerService);
    this.backgroundSyncService.register(() => this.fullSync());

    this.environmentService = new BrowserEnvironmentService(
      this.logService,
      this.stateProvider,
      this.accountService,
      process.env.ADDITIONAL_REGIONS as unknown as RegionConfig[],
    );

    this.appIdService = new AppIdService(this.storageService, this.logService);

    const sdkClientFactory = flagEnabled("sdk")
      ? new DefaultSdkClientFactory()
      : new NoopSdkClientFactory();
    this.sdkLoadService = new BrowserSdkLoadService(this.logService);

    if (devFlagEnabled("managedSettingsDevSource")) {
      // The dev source replaces host acquisition rather than layering on top of it. Left running,
      // the reader would find no policy on the developer's machine and clear the pushed profile.
      const devManagedSettingsService = new DevManagedSettingsService(SdkLoadService.Ready);
      devManagedSettingsService.pushExplicit(
        devFlagValue("managedSettingsDevSource") as Record<string, unknown>,
      );
      this.managedSettingsService = devManagedSettingsService;
    } else {
      this.managedSettingsService = new DefaultManagedSettingsService(SdkLoadService.Ready);
      this.managedConfigReader = new BrowserManagedConfigReader(
        this.managedSettingsService,
        this.logService,
      );
    }

    this.sdkService = new DefaultSdkService(
      sdkClientFactory,
      this.environmentService,
      this.platformUtilsService,
      this.accountService,
      () => this.kdfConfigService,
      () => this.keyService,
      () => this.accountCryptographicStateService,
      () => this.apiService,
      this.stateProvider,
      () => this.configService,
      this.v2UpgradeTokenStateService,
      this.managedSettingsService,
      this.appIdService,
      this.logService,
    );

    this.biometricStateService = new DefaultBiometricStateService(this.stateProvider);

    this.userNotificationSettingsService = new UserNotificationSettingsService(this.stateProvider);

    this.tokenService = new TokenService(
      this.singleUserStateProvider,
      this.globalStateProvider,
      this.platformUtilsService.supportsSecureStorage(),
      this.secureStorageService,
      this.encryptService,
      this.logService,
      logoutCallback,
    );

    this.popupViewCacheBackgroundService = new PopupViewCacheBackgroundService(
      this.messageListener,
      this.globalStateProvider,
      this.taskSchedulerService,
    );
    this.popupRouterCacheBackgroundService = new PopupRouterCacheBackgroundService(
      this.globalStateProvider,
    );

    this.migrationRunner = new MigrationRunner(
      this.storageService,
      this.logService,
      new MigrationBuilderService(),
      ClientType.Browser,
    );

    this.stateService = new DefaultStateService(
      this.storageService,
      this.secureStorageService,
      activeUserAccessor,
    );

    this.masterPasswordService = new MasterPasswordService(
      this.stateProvider,
      this.keyGenerationService,
      this.cryptoFunctionService,
      this.accountService,
    );

    this.i18nService = new I18nService(BrowserApi.getUILanguage(), this.globalStateProvider);

    this.kdfConfigService = new DefaultKdfConfigService(this.stateProvider);

    // Constructed before the key service, which depends on it to delete platform-specific copies of
    // the user key. Its own key service and vault timeout dependencies are lazy to break the cycle.
    const browserBiometricsService = new BackgroundBrowserBiometricsService(
      runtimeNativeMessagingBackground,
      () => this.configService,
      this.logService,
      () => this.keyService,
      this.biometricStateService,
      this.messagingService,
      () => this.vaultTimeoutSettingsService,
      () => this.ipcService,
      this.platformUtilsService,
    );
    // Temporary dependency cycle workaround, until browser biometrics is replaced by shared unlock
    this.biometricsService = browserBiometricsService;

    this.keyService = new DefaultKeyService(
      this.cryptoFunctionService,
      this.encryptService,
      this.platformUtilsService,
      this.logService,
      this.stateService,
      this.stateProvider,
      this.accountCryptographicStateService,
      browserBiometricsService,
    );

    this.autoUnlockService = new DefaultAutoUnlockService(
      this.keyService,
      this.stateService,
      this.stateProvider,
      this.platformUtilsService,
      this.logService,
    );

    this.legacyCompatKeyService = new DefaultLegacyCompatKeyService(
      this.keyGenerationService,
      this.cryptoFunctionService,
      this.encryptService,
      this.logService,
      this.accountService,
      this.kdfConfigService,
      this.keyService,
    );

    this.masterPasswordUnlockService = new DefaultMasterPasswordUnlockService(
      this.masterPasswordService,
      this.logService,
    );

    this.userDecryptionOptionsService = new UserDecryptionOptionsService(
      this.singleUserStateProvider,
    );
    this.organizationService = new DefaultOrganizationService(this.stateProvider);

    this.newPolicyService = new DefaultNewPolicyService(this.stateProvider);

    this.policyService = new DefaultPolicyService(
      this.stateProvider,
      this.organizationService,
      this.accountService,
      this.newPolicyService,
      () => this.sdkService,
    );

    const sessionTimeoutTypeService = new BrowserSessionTimeoutTypeService(
      this.platformUtilsService,
    );

    this.vaultTimeoutSettingsService = new DefaultVaultTimeoutSettingsService(
      this.accountService,
      this.userDecryptionOptionsService,
      this.autoUnlockService,
      this.tokenService,
      this.policyService,
      this.biometricStateService,
      this.stateProvider,
      this.logService,
      VaultTimeoutStringType.OnRestart, // default vault timeout
      sessionTimeoutTypeService,
    );

    this.apiService = new ApiService(
      this.tokenService,
      this.platformUtilsService,
      this.environmentService,
      this.appIdService,
      refreshAccessTokenErrorCallback,
      this.logService,
      (logoutReason: LogoutReason, userId?: UserId) => this.logout(logoutReason, userId),
      this.vaultTimeoutSettingsService,
      this.accountService,
      { createRequest: (url, request) => new Request(url, request) },
    );

    this.organizationUserApiService = new DefaultOrganizationUserApiService(this.apiService);
    this.organizationUserService = new DefaultOrganizationUserService(
      this.keyService,
      this.encryptService,
      this.organizationUserApiService,
      this.accountService,
      this.i18nService,
    );

    this.hibpApiService = new HibpApiService(this.apiService);
    this.fileUploadService = new FileUploadService(this.logService, this.apiService);
    this.searchService = new SearchService(this.logService, this.i18nService);

    this.badgeSettingsService = new BadgeSettingsService(this.stateProvider);
    this.policyApiService = new PolicyApiService(
      this.policyService,
      this.newPolicyService,
      this.apiService,
      this.accountService,
    );

    this.authService = new AuthService(
      this.accountService,
      this.messagingService,
      this.keyService,
      this.apiService,
      this.stateService,
      this.tokenService,
    );

    this.configApiService = new ConfigApiService(this.apiService);

    this.configService = new DefaultConfigService(
      this.configApiService,
      this.environmentService,
      this.logService,
      this.stateProvider,
      this.authService,
      this.sdkService,
    );

    this.availableRegionsService = new DefaultAvailableRegionsService(
      this.environmentService,
      this.configService,
    );

    this.govModeService = new DefaultGovModeService(this.environmentService);

    this.autoConfirmService = new DefaultAutomaticUserConfirmationService(
      this.apiService,
      this.organizationUserService,
      this.stateProvider,
      this.organizationService,
      this.organizationUserApiService,
      this.policyService,
      this.authService,
      this.accountService,
    );

    this.registerSdkService = new DefaultRegisterSdkService(
      sdkClientFactory,
      this.environmentService,
      this.platformUtilsService,
      this.accountService,
      this.apiService,
      this.stateProvider,
      this.configService,
      this.managedSettingsService,
      this.appIdService,
    );

    this.collectionEncryptionService = new DefaultCollectionEncryptionService(
      this.sdkService,
      this.logService,
      this.configService,
    );

    this.collectionService = new DefaultCollectionService(
      this.keyService,
      this.encryptService,
      this.i18nService,
      this.stateProvider,
      this.collectionEncryptionService,
      this.logService,
    );

    this.pinService = new PinService(this.sdkService);

    this.ipcContentScriptManagerService = new IpcContentScriptManagerService(this.configService);
    this.ipcService = new IpcBackgroundService(this.platformUtilsService, this.logService);

    this.unlockService = new BackgroundUnlockService(
      this.registerSdkService,
      this.accountCryptographicStateService,
      this.kdfConfigService,
      this.accountService,
      this.masterPasswordService,
      this.stateProvider,
      this.logService,
      this.biometricsService,
      this.biometricStateService,
      this.v2UpgradeTokenStateService,
      this.autoUnlockService,
      this.messagingService,
      this.messageListener,
    );
    // Started here rather than in bootstrap so an unlock the popup performs while the service
    // worker is starting up is not missed.
    this.unlockService.init();
    void browserBiometricsService.setUnlockService(this.unlockService);

    // Constructed after the unlock service, which it depends on.
    this.keyConnectorService = new KeyConnectorService(
      this.accountService,
      this.masterPasswordService,
      this.legacyCompatKeyService,
      this.apiService,
      this.tokenService,
      this.logService,
      this.organizationService,
      logoutCallback,
      this.stateProvider,
      this.configService,
      this.registerSdkService,
      this.accountCryptographicStateService,
      this.sdkService,
      this.userDecryptionOptionsService,
      this.unlockService,
    );

    this.passwordStrengthService = new PasswordStrengthService();

    this.passwordGenerationService = legacyPasswordGenerationServiceFactory(
      this.policyService,
      this.accountService,
      this.stateProvider,
      this.sdkService,
    );

    this.devicesApiService = new DevicesApiServiceImplementation(this.apiService);
    this.deviceTrustService = new DeviceTrustService(
      this.cryptoFunctionService,
      this.keyService,
      this.encryptService,
      this.appIdService,
      this.devicesApiService,
      this.i18nService,
      this.platformUtilsService,
      this.stateProvider,
      this.secureStorageService,
      this.userDecryptionOptionsService,
      this.logService,
      this.configService,
      this.accountService,
    );

    this.devicesService = new DevicesServiceImplementation(
      this.appIdService,
      this.devicesApiService,
      this.i18nService,
    );

    this.authRequestApiService = new DefaultAuthRequestApiService(this.apiService, this.logService);

    this.authRequestService = new AuthRequestService(
      this.appIdService,
      this.masterPasswordService,
      this.keyService,
      this.legacyCompatKeyService,
      this.encryptService,
      this.apiService,
      this.stateProvider,
      this.authRequestApiService,
      this.accountService,
      this.unlockService,
    );

    // Instantiated for its constructor side-effect: registers the login session timeout
    // task handler with the task scheduler in the background
    new DefaultLoginStrategySessionTimeoutService(
      this.taskSchedulerService,
      new DefaultLoginStrategyCacheService(this.globalStateProvider),
      this.logService,
      this.messagingService,
      this.messageListener,
    );
    this.billingAccountProfileStateService = new DefaultBillingAccountProfileStateService(
      this.stateProvider,
    );

    this.restrictedItemTypesService = new RestrictedItemTypesService(
      this.accountService,
      this.organizationService,
      this.policyService,
    );

    this.autofillSettingsService = new AutofillSettingsService(
      this.stateProvider,
      this.policyService,
      this.accountService,
      this.restrictedItemTypesService,
      this.configService,
    );

    this.ssoLoginService = new SsoLoginService(
      this.stateProvider,
      this.logService,
      this.policyService,
      this.environmentService,
    );

    this.userVerificationApiService = new UserVerificationApiService(this.apiService);

    this.domainSettingsService = new DefaultDomainSettingsService(
      this.stateProvider,
      this.policyService,
      this.accountService,
      this.configService,
      this.environmentService,
      this.authService,
    );

    this.targetingRulesDataService = new TargetingRulesDataService(
      this.apiService,
      this.domainSettingsService,
      this.configService,
      this.environmentService,
      this.taskSchedulerService,
      this.globalStateProvider,
      this.logService,
    );

    this.themeStateService = new DefaultThemeStateService(this.globalStateProvider);
    this.animationControlService = new DefaultAnimationControlService(this.globalStateProvider);

    this.cipherEncryptionService = new DefaultCipherEncryptionService(
      this.sdkService,
      this.logService,
    );

    this.cipherSdkService = new DefaultCipherSdkService(this.sdkService, this.logService);

    this.cipherFileUploadService = new CipherFileUploadService(
      this.apiService,
      this.fileUploadService,
      this.configService,
      this.cipherSdkService,
    );

    this.cipherService = new CipherService(
      this.keyService,
      this.legacyCompatKeyService,
      this.domainSettingsService,
      this.apiService,
      this.i18nService,
      this.autofillSettingsService,
      this.encryptService,
      this.cipherFileUploadService,
      this.configService,
      this.stateProvider,
      this.accountService,
      this.logService,
      this.cipherEncryptionService,
      this.messagingService,
      this.cipherSdkService,
    );
    this.folderService = new FolderService(
      this.keyService,
      this.encryptService,
      this.i18nService,
      this.cipherService,
      this.stateProvider,
      this.logService,
    );
    this.folderApiService = new FolderApiService(this.folderService, this.apiService);

    this.userVerificationService = new UserVerificationService(
      this.keyService,
      this.accountService,
      this.masterPasswordService,
      this.i18nService,
      this.userVerificationApiService,
      this.userDecryptionOptionsService,
      this.pinService,
      this.kdfConfigService,
      this.biometricsService,
      this.masterPasswordUnlockService,
    );

    this.vaultSettingsService = new VaultSettingsService(
      this.stateProvider,
      this.restrictedItemTypesService,
    );

    this.containerService = new ContainerService(
      this.keyService,
      this.encryptService,
      this.legacyCompatKeyService,
    );

    this.sendDecryptionService = new SendDecryptionService(
      this.sdkService,
      this.configService,
      this.legacyCompatKeyService,
    );
    this.sendStateProvider = new SendStateProvider(this.stateProvider);
    this.sendService = new SendService(
      this.accountService,
      this.keyService,
      this.i18nService,
      this.keyGenerationService,
      this.sendStateProvider,
      this.encryptService,
      this.configService,
      this.sdkService,
      this.sendDecryptionService,
    );
    const legacySendApiService = new SendApiService(
      this.apiService,
      this.fileUploadService,
      this.sendService,
      this.logService,
    );
    this.sendApiService = new SendApiServiceSelector(
      this.configService,
      legacySendApiService,
      new SendSdkApiService(
        this.sdkService,
        legacySendApiService,
        this.sendService,
        this.accountService,
        this.logService,
        this.sendDecryptionService,
      ),
    );

    this.avatarService = new AvatarService(this.apiService, this.stateProvider);

    this.providerService = new ProviderService(this.stateProvider);

    this.syncService = new DefaultSyncService(
      this.masterPasswordService,
      this.accountService,
      this.apiService,
      this.domainSettingsService,
      this.folderService,
      this.cipherService,
      this.keyService,
      this.collectionService,
      this.messagingService,
      this.policyService,
      this.newPolicyService,
      this.sendService,
      this.logService,
      this.keyConnectorService,
      this.providerService,
      this.folderApiService,
      this.organizationService,
      this.sendApiService,
      this.userDecryptionOptionsService,
      this.avatarService,
      logoutCallback,
      this.billingAccountProfileStateService,
      this.tokenService,
      this.authService,
      this.stateProvider,
      this.configService,
      this.sdkService,
    );

    this.syncServiceListener = new SyncServiceListener(
      this.syncService,
      this.messageListener,
      this.messagingService,
      this.logService,
    );

    this.eventUploadService = new EventUploadService(
      this.apiService,
      this.stateProvider,
      this.logService,
      this.authService,
      this.taskSchedulerService,
    );
    this.eventCollectionService = new EventCollectionService(
      this.cipherService,
      this.stateProvider,
      this.organizationService,
      this.eventUploadService,
      this.authService,
      this.accountService,
    );
    this.totpService = new TotpService(this.sdkService);

    this.scriptInjectorService = new BrowserScriptInjectorService(
      this.domainSettingsService,
      this.platformUtilsService,
      this.logService,
    );
    this.autofillLifecycleService = new DefaultAutofillLifecycleService(
      this.authService,
      this.logService,
    );
    this.autofillService = new AutofillService(
      this.cipherService,
      this.autofillSettingsService,
      this.totpService,
      this.eventCollectionService,
      this.logService,
      this.domainSettingsService,
      this.userVerificationService,
      this.billingAccountProfileStateService,
      this.scriptInjectorService,
      this.accountService,
      this.authService,
      this.userNotificationSettingsService,
      this.messageListener,
      this.animationControlService,
      this.autofillLifecycleService,
    );
    this.autofillOrchestrator = new DefaultAutofillOrchestrator(
      this.autofillLifecycleService,
      this.autofillService,
      this.cipherService,
      this.autofillSettingsService,
      this.accountService,
      this.platformUtilsService,
      () => this.updateOverlayCiphers(),
      this.logService,
    );
    this.auditService = new AuditService(
      this.cryptoFunctionService,
      this.apiService,
      this.hibpApiService,
    );

    this.importApiService = new ImportApiService(this.apiService);

    this.importMetadataService = new DefaultImportMetadataService(
      createSystemServiceProvider(
        new KeyServiceLegacyEncryptorProvider(
          this.encryptService,
          this.keyService,
          this.sdkService,
        ),
        this.stateProvider,
        this.policyService,
        buildExtensionRegistry(),
        this.logService,
        this.platformUtilsService,
        this.configService,
      ),
    );

    this.importService = new ImportService(
      this.cipherService,
      this.folderService,
      this.importApiService,
      this.i18nService,
      this.collectionService,
      this.keyService,
      this.encryptService,
      this.keyGenerationService,
      this.accountService,
      this.restrictedItemTypesService,
      this.configService,
      this.sdkService,
      this.syncService,
      this.organizationService,
    );

    this.individualVaultExportService = new IndividualVaultExportService(
      this.folderService,
      this.cipherService,
      this.keyGenerationService,
      this.keyService,
      this.encryptService,
      this.kdfConfigService,
      this.apiService,
      this.restrictedItemTypesService,
      this.logService,
    );

    this.exportApiService = new DefaultVaultExportApiService(this.apiService);

    this.organizationVaultExportService = new OrganizationVaultExportService(
      this.cipherService,
      this.exportApiService,
      this.keyGenerationService,
      this.keyService,
      this.encryptService,
      this.collectionService,
      this.kdfConfigService,
      this.restrictedItemTypesService,
    );

    this.exportService = new VaultExportService(
      this.individualVaultExportService,
      this.organizationVaultExportService,
      this.accountService,
    );

    this.browserInitialInstallService = new BrowserInitialInstallService(this.stateProvider);
    this.defaultPasswordManagerPromptStateAccessor = new DefaultPasswordManagerPromptStateAccessor(
      this.stateProvider,
    );

    if (BrowserApi.isManifestVersion(3)) {
      const registration = (self as unknown as { registration: ServiceWorkerRegistration })
        ?.registration;

      if (registration != null) {
        this.webPushConnectionService = new WorkerWebPushConnectionService(
          this.configService,
          new WebPushNotificationsApiService(this.apiService, this.appIdService),
          registration,
          this.stateProvider,
        );
      } else {
        this.webPushConnectionService = new UnsupportedWebPushConnectionService();
      }
    } else {
      this.webPushConnectionService = new UnsupportedWebPushConnectionService();
    }

    this.actionsService = new BrowserActionsService(this.logService, this.platformUtilsService);

    if (isNotificationsSupported()) {
      this.systemNotificationService = new BrowserSystemNotificationService(
        this.platformUtilsService,
      );
    } else {
      this.systemNotificationService = new UnsupportedSystemNotificationsService();
    }

    this.pendingAuthRequestStateService = new PendingAuthRequestsStateService(this.stateProvider);

    this.authRequestAnsweringService = new ExtensionAuthRequestAnsweringService(
      this.accountService,
      this.authService,
      this.masterPasswordService,
      this.messagingService,
      this.pendingAuthRequestStateService,
      this.actionsService,
      this.i18nService,
      this.platformUtilsService,
      this.systemNotificationService,
      this.logService,
    );

    this.serverNotificationsService = new DefaultServerNotificationsService(
      this.logService,
      this.syncService,
      this.appIdService,
      this.environmentService,
      logoutCallback,
      this.messagingService,
      this.accountService,
      new SignalRConnectionService(this.apiService, this.logService, this.platformUtilsService),
      this.authService,
      this.webPushConnectionService,
      this.authRequestAnsweringService,
      this.autoConfirmService,
      this.billingAccountProfileStateService,
    );

    this.fido2UserInterfaceService = new BrowserFido2UserInterfaceService(this.authService);
    this.fido2AuthenticatorService = new Fido2AuthenticatorService(
      this.cipherService,
      this.fido2UserInterfaceService,
      this.syncService,
      this.accountService,
      this.logService,
      // Keykeeper: refuses a counting passkey in a login kept out of Personal before it signs.
      this.policyService,
      // Keykeeper: asks the person again before a passkey sign-in where their setting or an
      // organization's says so (DESIGN.md, "Asking again before a passkey sign-in (D38)").
      passkeyAskAgain(
        this.stateProvider,
        this.organizationService,
        this.keyService,
        this.encryptService,
      ),
    );
    this.fido2ActiveRequestManager = new Fido2ActiveRequestManager();
    this.fido2ClientService = new Fido2ClientService(
      this.fido2AuthenticatorService,
      this.configService,
      this.authService,
      this.vaultSettingsService,
      this.domainSettingsService,
      this.taskSchedulerService,
      this.fido2ActiveRequestManager,
      this.logService,
    );

    this.systemService = new SystemService(
      this.platformUtilsService,
      this.autofillSettingsService,
      this.taskSchedulerService,
    );

    this.processReloadService = new BrowserProcessReloadService(
      this.pinService,
      this.messagingService,
      this.vaultTimeoutSettingsService,
      this.accountService,
      this.logService,
      this.authService,
      this.taskSchedulerService,
    );

    // Background

    const permissionsPolicyBackground = new PermissionsPolicyBackground(
      chrome.webRequest,
      chrome.tabs,
      chrome.webNavigation,
      chrome.runtime,
    );
    this.fido2Background = new Fido2Background(
      this.logService,
      this.fido2ActiveRequestManager,
      this.fido2ClientService,
      this.vaultSettingsService,
      this.scriptInjectorService,
      this.authService,
      permissionsPolicyBackground,
    );

    const logoutService = new DefaultLogoutService(this.messagingService, this.logService);
    this.lockService = new ExtensionLockService(
      this.accountService,
      this.biometricsService,
      this.vaultTimeoutSettingsService,
      logoutService,
      this.messagingService,
      this.folderService,
      this.stateEventRunnerService,
      this.cipherService,
      this.authService,
      this.systemService,
      this.processReloadService,
      this.logService,
      this.keyService,
      this,
    );

    this.vaultTimeoutService = new VaultTimeoutService(
      this.accountService,
      this.platformUtilsService,
      this.authService,
      this.vaultTimeoutSettingsService,
      this.taskSchedulerService,
      this.logService,
      this.lockService,
      logoutService,
    );

    this.runtimeBackground = new RuntimeBackground(
      this,
      this.autofillService,
      this.platformUtilsService as BrowserPlatformUtilsService,
      this.autofillSettingsService,
      this.environmentService,
      this.messagingService,
      this.logService,
      this.configService,
      this.messageListener,
      this.accountService,
      this.lockService,
      this.billingAccountProfileStateService,
      this.browserInitialInstallService,
      this.autofillLifecycleService,
      this.defaultPasswordManagerPromptStateAccessor,
      this.autofillOrchestrator,
      this.#intraprocessMessageSender,
    );
    this.nativeMessagingBackground = new NativeMessagingBackground(
      this.encryptService,
      this.cryptoFunctionService,
      this.appIdService,
      this.platformUtilsService,
      this.logService,
      this.accountService,
    );
    this.commandsBackground = new CommandsBackground(
      this,
      this.platformUtilsService,
      this.authService,
      // Keykeeper: for the page in front, so the password follows its site's rules.
      () =>
        from(BrowserApi.getTabFromCurrentWindow()).pipe(
          switchMap((tab) => this.generatePasswordToClipboard(tab ?? undefined)),
        ),
      this.accountService,
      this.lockService,
      this.#intraprocessMessageSender,
      this.messageListener,
    );

    this.taskService = new DefaultTaskService(
      this.stateProvider,
      this.apiService,
      this.organizationService,
      this.authService,
      this.serverNotificationsService,
      this.messageListener,
    );

    this.changeLoginPasswordService = new DefaultChangeLoginPasswordService(
      this.apiService,
      this.environmentService,
      this.domainSettingsService,
    );

    this.notificationBackground = new NotificationBackground(
      this.accountService,
      this.authService,
      this.autofillService,
      this.cipherService,
      this.collectionService,
      this.configService,
      this.domainSettingsService,
      this.environmentService,
      this.folderService,
      this.logService,
      this.organizationService,
      this.policyService,
      this.themeStateService,
      this.userNotificationSettingsService,
      this.taskService,
      this.changeLoginPasswordService,
      this.messagingService,
      this.fido2Background,
      this.#intraprocessMessageSender,
      this.messageListener,
    );

    this.overlayNotificationsBackground = new OverlayNotificationsBackground(
      this.logService,
      this.notificationBackground,
    );

    this.autoSubmitLoginBackground = new AutoSubmitLoginBackground(
      this.logService,
      this.autofillLifecycleService,
      this.scriptInjectorService,
      this.authService,
      this.platformUtilsService,
      this.policyService,
      this.accountService,
    );

    this.inlineMenuFieldQualificationService = new InlineMenuFieldQualificationService();
    this.autofillTriageService = new AutofillTriageService(
      this.inlineMenuFieldQualificationService,
    );

    const contextMenuClickedHandler = new ContextMenuClickedHandler(
      (options) => this.platformUtilsService.copyToClipboard(options.text),
      async (tab) => {
        // Keykeeper: the page's site, for its password rules.
        await firstValueFrom(this.generatePasswordToClipboard(tab), { defaultValue: undefined });
      },
      async (tab, cipher, frameId) => {
        if (tab == null) {
          return;
        }

        // The user chose this cipher from the context menu, so a fill that placed nothing is
        // mitigated by copying its code. See `autofill.design.md`, "Outcomes".
        // Keykeeper: a card may fill the frame the menu was opened in (keykeeper/card-frames.ts).
        const result = await this.autofillOrchestrator.autofillTabWithCipher(
          tab,
          cipher,
          frameId != null ? { keykeeperStartFrameId: frameId } : undefined,
        );
        if (shouldAutoCopyTotp(result)) {
          this.platformUtilsService.copyToClipboard(result.totp);
        }
      },
      (tabId, frameId) => this.autofillOrchestrator.collectAutofillTriage(tabId, frameId),
      this.authService,
      this.cipherService,
      this.totpService,
      this.eventCollectionService,
      this.userVerificationService,
      this.accountService,
      this.autofillTriageService,
      new WebmapperDraftService(this.stateProvider),
      this.#intraprocessMessageSender,
    );

    this.contextMenusBackground = new ContextMenusBackground(
      contextMenuClickedHandler,
      this.messageListener,
      this.logService,
    );

    this.idleBackground = new IdleBackground(
      this.vaultTimeoutService,
      this.serverNotificationsService,
      this.accountService,
      this.vaultTimeoutSettingsService,
      this.lockService,
      logoutService,
    );

    this.usernameGenerationService = legacyUsernameGenerationServiceFactory(
      this.apiService,
      this.i18nService,
      this.keyService,
      this.sdkService,
      this.policyService,
      this.accountService,
      this.stateProvider,
    );

    this.mainContextMenuHandler = new MainContextMenuHandler(
      this.tokenService,
      this.autofillSettingsService,
      this.i18nService,
      this.logService,
      this.billingAccountProfileStateService,
      this.accountService,
      this.restrictedItemTypesService,
      this.configService,
    );

    this.cipherContextMenuHandler = new CipherContextMenuHandler(
      this.mainContextMenuHandler,
      this.authService,
      this.cipherService,
      this.accountService,
    );

    if (chrome.webRequest != null && chrome.webRequest.onAuthRequired != null) {
      this.webRequestBackground = new WebRequestBackground(
        this.platformUtilsService,
        this.cipherService,
        this.authService,
        this.accountService,
        chrome.webRequest,
        this.autofillSettingsService,
        this.eventCollectionService,
        this.logService,
      );
    }

    this.cipherAuthorizationService = new DefaultCipherAuthorizationService(
      this.collectionService,
      this.organizationService,
      this.accountService,
    );

    this.phishingDataService = new PhishingDataService(
      this.apiService,
      this.taskSchedulerService,
      this.globalStateProvider,
      this.logService,
      this.platformUtilsService,
    );

    this.phishingDetectionSettingsService = new PhishingDetectionSettingsService(
      this.accountService,
      this.billingAccountProfileStateService,
      this.configService,
      this.logService,
      this.organizationService,
      this.platformUtilsService,
      this.stateProvider,
    );

    this.phishingDetectionService = new PhishingDetectionService(
      this.logService,
      this.phishingDataService,
      this.phishingDetectionSettingsService,
      this.messageListener,
      this.eventCollectionService,
      this.organizationService,
      this.accountService,
    );

    this.sharedUnlockSettingsService = new DefaultSharedUnlockSettingsService(this.stateProvider);
    this.sharedUnlockPeerService = new DefaultSharedUnlockPeerService(
      this.ipcService,
      this.accountService,
      this.lockService,
      this.platformUtilsService,
      this.vaultTimeoutSettingsService,
      this.environmentService,
      this.sharedUnlockSettingsService,
      this.unlockService,
      this.configService,
      this.stateProvider,
    );

    this.endUserNotificationService = new DefaultEndUserNotificationService(
      this.stateProvider,
      this.apiService,
      this.serverNotificationsService,
      this.authService,
      this.logService,
    );

    this.badgeService = new BadgeService(
      new DefaultBadgeBrowserApi(this.platformUtilsService),
      this.logService,
    );
    this.authStatusBadgeUpdaterService = new AuthStatusBadgeUpdaterService(
      this.badgeService,
      this.accountService,
      this.authService,
    );

    // Synchronous startup
    if (this.webPushConnectionService instanceof WorkerWebPushConnectionService) {
      this.webPushConnectionService.start();
    }

    // Putting this here so that all other services are initialized prior to trying to hook up
    // subscriptions to the notification chrome events.
    this.initNotificationSubscriptions();
  }

  async bootstrap() {
    this.containerService.attachToGlobal(self);

    // Acquired first so no consumer can observe an empty profile that acquisition would have
    // filled. Pushing before the SDK loads is safe: the profile is mirrored into the SDK handle
    // lazily, once the WASM module is ready. Absent when a dev source supplies the profile instead.
    await this.managedConfigReader?.init();

    await this.sdkLoadService.loadAndInit();
    // Only the "true" background should run migrations
    await this.migrationRunner.run();

    // This is here instead of in the InitService b/c we don't plan for
    // side effects to run in the Browser InitService.
    const accounts = await firstValueFrom(this.accountService.accounts$);
    const userIds = Object.keys(accounts) as UserId[];
    await this.tokenService.cleanupTokenStorage(userIds);

    for (const userId of userIds) {
      try {
        await this.unlockService.unlockWithAutoUnlockKey(userId);
      } catch (e) {
        this.logService.error("Failed to auto-unlock user on bootstrap", e);
      }
    }

    await (this.i18nService as I18nService).init();
    (this.eventUploadService as EventUploadService).init(true);

    this.popupViewCacheBackgroundService.startObservingMessages();
    this.popupRouterCacheBackgroundService.init();

    await this.vaultTimeoutService.init(true);
    this.fido2Background.init();
    // Wire the autofill lifecycle before runtime init triggers script
    // injection, so the onConnect listener is registered before any frame
    // connects.
    this.autofillLifecycleService.init();
    await this.runtimeBackground.init();
    this.autofillOrchestrator.init();
    await this.notificationBackground.init();
    this.overlayNotificationsBackground.init();
    // Keykeeper: on-device reminders before items expire.
    this.keykeeperExpirationReminders = new KeykeeperExpirationReminders(
      this.authService,
      this.accountService,
      this.cipherService,
      this.stateProvider,
    );
    this.keykeeperExpirationReminders.init();
    // Keykeeper: an unpacked test build reloads itself when a newer one replaces its files.
    void new KeykeeperDevReload().init();
    // Keykeeper: site fixes for autofill, and sharing the ones people make.
    this.keykeeperSiteFixes = new KeykeeperSiteFixes(
      this.apiService,
      this.accountService,
      this.authService,
      this.stateProvider,
    );
    this.keykeeperSiteFixes.init();
    siteFixHooks.rulesFor = (url) => this.keykeeperSiteFixes.rulesByKind(url);
    siteFixHooks.share = (rule) => this.keykeeperSiteFixes.share(rule);
    // Keykeeper: site rules from the signed feed the server mirrors,
    // PassBundle's or the operator's own (autofill/keykeeper/site-rules.ts).
    this.keykeeperSiteRules = new KeykeeperSiteRules({
      apiService: this.apiService,
      accountService: this.accountService,
      authService: this.authService,
      stateProvider: this.stateProvider,
      environmentService: this.environmentService,
    });
    this.keykeeperSiteRules.init();
    siteRuleHooks.rulesFor = (url) => this.keykeeperSiteRules.rulesFor(url);
    // Keykeeper: "Never fill this field on this site", for every item, from
    // the account's encrypted settings.
    this.keykeeperSiteNeverFill = new KeykeeperSiteNeverFill(
      this.stateProvider,
      this.keyService,
      this.encryptService,
      this.accountService,
    );
    siteNeverFillHooks.rulesFor = (url) => this.keykeeperSiteNeverFill.rulesFor(url);
    siteNeverFillHooks.add = (rule) => this.keykeeperSiteNeverFill.add(rule);
    siteNeverFillHooks.remove = (rule) => this.keykeeperSiteNeverFill.remove(rule);
    // Keykeeper: the fill picker matches an item to a page as autofill does.
    const itemMatches = async (cipher: CipherView, url: string) => {
      const equivalentDomains = await firstValueFrom(
        this.domainSettingsService.getUrlEquivalentDomains(url),
      );
      const defaultUriMatch = await firstValueFrom(
        this.domainSettingsService.resolvedDefaultUriMatchStrategy$,
      );
      return cipher.login?.matchesUri(url, equivalentDomains, defaultUriMatch) ?? false;
    };
    fillPickerHooks.itemMatches = itemMatches;
    // Keykeeper: and offers an item's two-step code only where it shows.
    fillPickerHooks.showsTotp = (cipher) => this.autofillService.showsTotp(cipher);
    // Keykeeper: and suggests a custom field only where upstream's autofill
    // would fill at all.
    fillPickerHooks.excluded = AutofillService.isExcludedFromFillRules;
    // Keykeeper: "Open and fill": a login's open button fills the tab it opens, once.
    this.keykeeperOpenAndFill = new KeykeeperOpenAndFill({
      autofillService: this.autofillService,
      fill: (options) => this.autofillOrchestrator.fillCipher(options),
      cipherService: this.cipherService,
      accountService: this.accountService,
      authService: this.authService,
      passwordRepromptRequired: async (cipher) =>
        cipher.reprompt === CipherRepromptType.Password &&
        (await this.userVerificationService.hasMasterPassword()),
      itemMatches,
      defaultMatch: () =>
        firstValueFrom(this.domainSettingsService.resolvedDefaultUriMatchStrategy$),
      isBlocked: async (url) => {
        const blocked = await firstValueFrom(this.domainSettingsService.blockedInteractionsUris$);
        return blocked != null && isUrlInList(url, blocked);
      },
      copyToClipboard: (text) => this.platformUtilsService.copyToClipboard(text),
      logError: (error) => this.logService.error(error),
    });
    this.keykeeperOpenAndFill.init();
    // Keykeeper: assisted password change, on the site, in a tab it opens.
    this.keykeeperPasswordChange = new KeykeeperPasswordChange({
      cipherService: this.cipherService,
      accountService: this.accountService,
      authService: this.authService,
      passwordRepromptRequired: async (cipher) =>
        cipher.reprompt === CipherRepromptType.Password &&
        (await this.userVerificationService.hasMasterPassword()),
      itemMatches,
      defaultMatch: () =>
        firstValueFrom(this.domainSettingsService.resolvedDefaultUriMatchStrategy$),
      isBlocked: async (url) => {
        const blocked = await firstValueFrom(this.domainSettingsService.blockedInteractionsUris$);
        return blocked != null && isUrlInList(url, blocked);
      },
      generatePassword: () => this.keykeeperGeneratePassword(),
      inject: (tabId) =>
        this.scriptInjectorService.inject({
          tabId,
          injectDetails: { file: PASSWORD_CHANGE_SCRIPT, frame: 0, runAt: "document_idle" },
        }),
      send: (tabId, message) =>
        new Promise((resolve) =>
          chrome.tabs.sendMessage(tabId, message, { frameId: 0 }, (response) => {
            // Nothing there to answer, or the page went away: no answer.
            void chrome.runtime.lastError;
            resolve(response);
          }),
        ),
      t: (key, ...substitutions) => this.i18nService.t(key, ...substitutions),
      // Organizations allow it unless they turned it off, as the person's sync says.
      organizationsAllowing: async (userId) =>
        allowedIn(await firstValueFrom(this.organizationService.organizations$(userId))),
      // Upstream's client events, sent at once: the organization's log says how it changed.
      collectEvent: (type, cipherId, organizationId) =>
        this.eventCollectionService.collect(type as EventType, cipherId, true, organizationId),
      // The web vault's hand-offs come only from the account's own web vault
      // (DESIGN.md, "From the web vault, a list at a time").
      webVaultOrigin: async (userId) => {
        const environment = await firstValueFrom(this.environmentService.getEnvironment$(userId));
        try {
          return new URL(environment.getWebVaultUrl()).origin;
        } catch {
          return null;
        }
      },
      // The list page in a window of its own, beside the web vault's, as the
      // master password prompt opens; one at a time.
      openWalkPage: async (windowId) => {
        await BrowserPopupUtils.openPopout(PASSWORD_CHANGE_WALK_PAGE, {
          singleActionKey: "keykeeper_passwordChangeWalk",
          senderWindowId: windowId,
        });
      },
      showWalkInToolbar: async (show) => {
        await BrowserApi.getBrowserAction().setPopup({
          popup: show ? PASSWORD_CHANGE_WALK_PAGE : ExtensionPageUrls.Index,
        });
      },
      // "Change several" (DESIGN.md, "Change several"): a batch asks for the
      // master password, so only an account that has one runs one.
      hasMasterPassword: () => this.userVerificationService.hasMasterPassword(),
      // A normal window, focused and not minimized, placed by the browser:
      // never a hidden, offscreen, or headless one. Its first tab is the
      // batch's page.
      openBatchWindow: async () => {
        const [path, route] = PASSWORD_CHANGE_BATCH_PAGE.split("#");
        const created = await BrowserApi.createWindow({
          url: `${chrome.runtime.getURL(path)}?uilocation=popout#${route}`,
          type: "normal",
          state: "normal",
          focused: true,
        });
        return created?.id == null
          ? null
          : { windowId: created.id, pageTabId: created.tabs?.[0]?.id ?? null };
      },
      openTabIn: (windowId, url) =>
        new Promise((resolve) =>
          chrome.tabs.create({ windowId, url, active: true }, (tab) => {
            void chrome.runtime.lastError;
            resolve(tab);
          }),
        ),
      closeTab: (tabId) => BrowserApi.closeTab(tabId),
      showTab: async (tabId) => BrowserApi.focusTab(tabId),
      windowShown: async (windowId) => {
        const shown = await BrowserApi.getWindowById(windowId);
        void chrome.runtime.lastError;
        return shown != null && shown.state !== "minimized";
      },
      // Counts only, never a site or a login's name: a notification can show on a locked screen.
      notify: async (id, title, message) => {
        await chrome.notifications?.create(id, {
          type: "basic",
          iconUrl: chrome.runtime.getURL("images/icon128.png"),
          title,
          message,
          priority: 1,
        });
      },
      // The login's current authenticator code, for a code a batch's site asks for.
      totpCode: async (cipher) =>
        cipher.login?.totp
          ? ((await firstValueFrom(this.totpService.getCode$(cipher.login.totp)))?.code ?? null)
          : null,
      // A change waits while a sign-in check runs (DESIGN.md, "Check sign-in").
      checkRunning: () => this.keykeeperSignInCheck?.isRunning() === true,
      logError: (error) => this.logService.error(error),
    });
    this.keykeeperPasswordChange.init();
    // Keykeeper: "Check sign-in" (DESIGN.md, "Check sign-in"): the same page
    // checks and content script as an assisted change, changing nothing but
    // the record of its result on the item.
    this.keykeeperSignInCheck = new KeykeeperSignInCheck({
      cipherService: this.cipherService,
      // The date and the result of each login's last check, for the account,
      // never on the item, until the synced "last used" map keeps them.
      lastCheck: async (userId, cipherId) =>
        (await firstValueFrom(this.stateProvider.getUser(userId, SIGN_IN_CHECKS).state$))?.[
          cipherId
        ] ?? null,
      recordCheck: async (userId, cipherId, result) => {
        await this.stateProvider
          .getUser(userId, SIGN_IN_CHECKS)
          .update((checks) => withSignInCheck(checks, cipherId, result, new Date()));
      },
      accountService: this.accountService,
      authService: this.authService,
      passwordRepromptRequired: async (cipher) =>
        cipher.reprompt === CipherRepromptType.Password &&
        (await this.userVerificationService.hasMasterPassword()),
      itemMatches,
      defaultMatch: () =>
        firstValueFrom(this.domainSettingsService.resolvedDefaultUriMatchStrategy$),
      isBlocked: async (url) => {
        const blocked = await firstValueFrom(this.domainSettingsService.blockedInteractionsUris$);
        return blocked != null && isUrlInList(url, blocked);
      },
      inject: (tabId) =>
        this.scriptInjectorService.inject({
          tabId,
          injectDetails: { file: PASSWORD_CHANGE_SCRIPT, frame: 0, runAt: "document_idle" },
        }),
      send: (tabId, message) =>
        new Promise((resolve) =>
          chrome.tabs.sendMessage(tabId, message, { frameId: 0 }, (response) => {
            void chrome.runtime.lastError;
            resolve(response);
          }),
        ),
      t: (key, ...substitutions) => this.i18nService.t(key, ...substitutions),
      organizationsAllowing: async (userId) =>
        allowedIn(await firstValueFrom(this.organizationService.organizations$(userId))),
      totpCode: async (cipher) =>
        cipher.login?.totp
          ? ((await firstValueFrom(this.totpService.getCode$(cipher.login.totp)))?.code ?? null)
          : null,
      changeRunning: () => this.keykeeperPasswordChange.isBusy(),
      webVaultOrigin: async (userId) => {
        const environment = await firstValueFrom(this.environmentService.getEnvironment$(userId));
        try {
          return new URL(environment.getWebVaultUrl()).origin;
        } catch {
          return null;
        }
      },
      openCheckPage: async (cipherId, windowId) => {
        await BrowserPopupUtils.openPopout(`${SIGN_IN_CHECK_PAGE}?cipherId=${cipherId}`, {
          singleActionKey: "keykeeper_signInCheck",
          senderWindowId: windowId,
        });
      },
      logError: (error) => this.logService.error(error),
    });
    this.keykeeperSignInCheck.init();
    // Keykeeper: join the client organization named by the MSP's install command.
    this.keykeeperEnrollment = new KeykeeperEnrollment(
      this.accountService,
      this.authService,
      this.apiService,
      this.keyService,
      this.legacyCompatKeyService,
      this.encryptService,
      this.syncService,
      this.environmentService,
      this.organizationService,
      this.cryptoFunctionService,
    );
    this.keykeeperEnrollment.init();
    // Keykeeper: biometric unlock through the desktop agent.
    this.keykeeperAgentBiometrics = new KeykeeperAgentBiometrics(
      () => this.nativeMessagingBackground,
      this.keyService,
      this.accountService,
    );
    // Keykeeper: an MSP's background work, as in the web vault.
    const mspRequests = new KeykeeperMspRequests(this.apiService);
    this.keykeeperMspWork = new KeykeeperMspWork(
      mspRequests,
      new KeykeeperTemplateSender(
        mspRequests,
        this.cipherService,
        new DefaultCollectionAdminService(
          this.apiService,
          this.keyService,
          this.encryptService,
          this.collectionService,
          this.organizationService,
        ),
        this.accountService,
        this.syncService,
        this.keyService,
        this.encryptService,
      ),
      this.accountService,
      this.authService,
      this.cipherService,
      this.organizationService,
      this.collectionService,
      this.organizationUserService,
      this.syncService,
      new KeykeeperJoinChecks(this.keyService, this.encryptService, this.stateProvider),
      new KeykeeperScriptRefresher(
        mspRequests,
        new KeykeeperScriptCopies(this.encryptService),
        this.keyService,
        this.cipherService,
        this.accountService,
      ),
    );
    startMspWork(this.keykeeperMspWork);
    // Keykeeper: enrolls people in account recovery at unlock, where their
    // organization turned it on after they joined, only to the organization
    // key the install command names (recovery-at-unlock.ts).
    this.keykeeperRecoveryAtUnlock = extensionRecoveryAtUnlock({
      accountService: this.accountService,
      authService: this.authService,
      organizationService: this.organizationService,
      policyService: this.policyService,
      syncService: this.syncService,
      keyService: this.keyService,
      encryptService: this.encryptService,
      apiService: this.apiService,
      organizationUserApiService: this.organizationUserApiService,
      i18nService: this.i18nService,
      stateProvider: this.stateProvider,
      logService: this.logService,
      pin: () => this.keykeeperEnrollment.recoveryPin(),
    });
    this.keykeeperRecoveryAtUnlock.start();
    // Keykeeper: the generator's settings, and the fields never filled on a
    // site, follow someone to each device.
    new KeykeeperGeneratorSettingsSync(
      this.apiService,
      this.accountService,
      this.authService,
      this.syncService,
      this.keyService,
      this.encryptService,
      this.stateProvider,
      this.logService,
      undefined,
      undefined,
      [this.keykeeperSiteNeverFill.syncedPart()],
    ).start();
    // Keykeeper: the browser's own card and address autofill, off in a work
    // profile when an organization of an account signed in here turns them
    // off (DESIGN.md, "Addresses and cards").
    new KeykeeperBrowserAutofillSwitches(
      chromePrivacySwitches(),
      localStateStore(),
      accountOrgs$(
        this.accountService.accounts$.pipe(
          switchMap((accounts) => {
            const ids = Object.keys(accounts ?? {}) as UserId[];
            return ids.length === 0
              ? of([] as string[])
              : combineLatest(
                  ids.map((id) =>
                    this.authService
                      .authStatusFor$(id)
                      .pipe(
                        map((status) => (status === AuthenticationStatus.LoggedOut ? null : id)),
                      ),
                  ),
                ).pipe(map((signedIn) => signedIn.filter((id): id is UserId => id != null)));
          }),
          distinctUntilChanged((a, b) => a.join() === b.join()),
        ),
        (userId) =>
          this.organizationService.organizations$(userId as UserId).pipe(
            map((orgs) =>
              (orgs ?? []).map((o) => ({
                id: o.id,
                name: o.name,
                member: o.status === OrganizationUserStatusType.Confirmed && o.enabled,
                keykeeperBrowserAutofill: o.keykeeperBrowserAutofill,
              })),
            ),
          ),
      ),
    ).start();
    // Keykeeper: how many of someone's own passwords are weak or reused, in
    // numbers only, for their organizations' admins (DESIGN.md, "Members' own
    // passwords").
    new KeykeeperOwnHealthWatch(
      this.accountService,
      this.authService,
      this.cipherService,
      (password, hints) =>
        this.passwordStrengthService.getPasswordStrength(password, null, hints)?.score ?? null,
      new KeykeeperOwnHealthReporter(this.apiService, this.organizationService, this.logService),
    ).start();
    this.commandsBackground.init();
    this.contextMenusBackground?.init();
    // Disable the side panel globally on startup so Bitwarden does not appear in
    // Chrome's side panel picker. It is enabled per-tab on demand when the user
    // triggers autofill triage via the context menu.
    if (BrowserApi.isSidePanelApiSupported) {
      await BrowserApi.setSidePanelOptions({ enabled: false });
    }
    this.idleBackground.init();
    this.webRequestBackground?.startListening();
    this.syncServiceListener?.listener$().subscribe();
    await this.autoSubmitLoginBackground.init();
    await this.targetingRulesDataService.init();

    // If the user is logged out, switch to the next account
    // TODO: PM-44635 - Use AccountSwitcherService.resolveActiveAccount() from
    // @bitwarden/common/auth/account-switcher, which never picks a logged-out account.
    const active = await firstValueFrom(this.accountService.activeAccount$);
    if (active != null) {
      const authStatus = await firstValueFrom(
        this.authService.authStatuses$.pipe(map((statuses) => statuses[active.id])),
      );
      if (authStatus === AuthenticationStatus.LoggedOut) {
        const nextUpAccount = await firstValueFrom(this.accountService.nextUpAccount$);
        await this.switchAccount(nextUpAccount?.id);
      }
    }

    await this.initOverlayAndTabsBackground();
    await this.ipcContentScriptManagerService.init();
    await this.ipcService.init();
    await this.sharedUnlockPeerService.start();
    this.badgeService.startListening();

    return new Promise<void>((resolve) => {
      setTimeout(async () => {
        await this.fullSync(false);
        this.backgroundSyncService.init();
        this.serverNotificationsService.startListening();

        this.taskService.listenForTaskNotifications();
        this.endUserNotificationService.listenForEndUserNotifications();
        resolve();
      }, 500);
    });
  }

  async refreshMenu(forLocked = false) {
    if (!chrome.windows || !chrome.contextMenus) {
      return;
    }

    await MainContextMenuHandler.removeAll();

    if (forLocked) {
      await this.mainContextMenuHandler?.noAccess();
      this.onUpdatedRan = this.onReplacedRan = false;
      return;
    }

    const contextMenuIsEnabled = await this.mainContextMenuHandler?.init();
    if (!contextMenuIsEnabled) {
      this.onUpdatedRan = this.onReplacedRan = false;
      return;
    }

    const tab = await BrowserApi.getTabFromCurrentWindow();

    if (tab) {
      const currentUrlIsBlocked = await firstValueFrom(
        this.domainSettingsService.blockedInteractionsUris$.pipe(
          map((blockedInteractionsUrls) => {
            if (blockedInteractionsUrls && tab?.url?.length) {
              return isUrlInList(tab.url, blockedInteractionsUrls);
            }

            return false;
          }),
        ),
      );

      await this.cipherContextMenuHandler?.update(tab.url, currentUrlIsBlocked);
      this.onUpdatedRan = this.onReplacedRan = false;
    }
  }

  async updateOverlayCiphers() {
    // `overlayBackground` is null in popup only contexts
    if (this.overlayBackground) {
      await this.overlayBackground.updateOverlayCiphers();
    }
  }

  /**
   * Switch accounts to indicated userId -- null is no active user
   */
  async switchAccount(userId: UserId) {
    let nextAccountStatus: AuthenticationStatus;
    try {
      // HACK to ensure account is switched before proceeding
      const switchPromise = firstValueFrom(
        this.accountService.activeAccount$.pipe(
          filter((account) => (account?.id ?? null) === (userId ?? null)),
          timeout({
            first: 1_000,
            with: () => {
              throw new Error(
                "The account switch process did not complete in a reasonable amount of time.",
              );
            },
          }),
        ),
      );
      await this.popupViewCacheBackgroundService.clearState();
      await this.accountService.switchAccount(userId);
      await switchPromise;

      if (userId == null) {
        await this.refreshMenu();
        await this.updateOverlayCiphers();
        this.messagingService.send("goHome");
        return;
      }

      nextAccountStatus = await this.authService.getAuthStatus(userId);

      await this.systemService.clearPendingClipboard();

      if (nextAccountStatus === AuthenticationStatus.LoggedOut) {
        this.messagingService.send("goHome");
      } else if (nextAccountStatus === AuthenticationStatus.Locked) {
        this.messagingService.send("locked", { userId: userId });
      } else {
        this.messagingService.send("unlocked", { userId: userId });
        await this.refreshMenu();
        await this.updateOverlayCiphers();
        await this.syncService.fullSync(false);
      }
    } finally {
      this.messagingService.send("switchAccountFinish", {
        userId: userId,
        status: nextAccountStatus,
      });
    }
  }

  // TODO: PM-21212 - consolidate the logic of this method into the new ExtensionLogoutService
  async logout(logoutReason: LogoutReason, userId?: UserId) {
    const activeUserId = await firstValueFrom(
      this.accountService.activeAccount$.pipe(
        map((a) => a?.id),
        timeout({
          first: 2000,
          with: () => {
            throw new Error("No active account found to logout");
          },
        }),
      ),
    );

    const userBeingLoggedOut = userId ?? activeUserId;

    // Keykeeper: the desktop agent forgets this account's key.
    if (await this.biometricStateService.getBiometricUnlockEnabled(userBeingLoggedOut)) {
      await this.keykeeperAgentBiometrics.remove(userBeingLoggedOut);
    }

    await this.eventUploadService.uploadEvents(userBeingLoggedOut);

    // TODO: PM-44635 - Use AccountSwitcherService.nextSwitchableAccount$ from
    // @bitwarden/common/auth/account-switcher, which never picks a logged-out account.
    const newActiveUser =
      userBeingLoggedOut === activeUserId
        ? await firstValueFrom(this.accountService.nextUpAccount$.pipe(map((a) => a?.id)))
        : null;

    await this.switchAccount(newActiveUser);

    // HACK: We shouldn't wait for the authentication status to change but instead subscribe to the
    // authentication status to do various actions.
    const logoutPromise = firstValueFrom(
      this.authService.authStatusFor$(userBeingLoggedOut).pipe(
        filter((authenticationStatus) => authenticationStatus === AuthenticationStatus.LoggedOut),
        timeout({
          first: 5_000,
          with: () => {
            throw new Error("The logout process did not complete in a reasonable amount of time.");
          },
        }),
      ),
    );

    await Promise.all([
      this.cipherService.clear(userBeingLoggedOut),
      this.folderService.clear(userBeingLoggedOut),
      this.biometricStateService.logout(userBeingLoggedOut),
      this.popupViewCacheBackgroundService.clearState(),
      this.pinService.logout(userBeingLoggedOut),
      /* We intentionally do not clear:
       *  - autofillSettingsService
       *  - badgeSettingsService
       *  - userNotificationSettingsService
       */
    ]);

    await this.keyService.clearKeys(userBeingLoggedOut);

    //Needs to be checked before state is cleaned
    const needStorageReseed = await this.needsStorageReseed(userBeingLoggedOut);

    await this.stateService.clean({ userId: userBeingLoggedOut });
    await this.tokenService.clearTokens(userBeingLoggedOut);
    await this.accountService.clean(userBeingLoggedOut);

    await this.stateEventRunnerService.handleEvent("logout", userBeingLoggedOut);

    // HACK: Wait for the user logging outs authentication status to transition to LoggedOut
    await logoutPromise;

    this.messagingService.send("doneLoggingOut", {
      logoutReason: logoutReason,
      userId: userBeingLoggedOut,
    });

    if (needStorageReseed) {
      await this.reseedStorage();
    }

    if (BrowserApi.isManifestVersion(3)) {
      // FIXME: Verify that this floating promise is intentional. If it is, add an explanatory comment and ensure there is proper error handling.
      // eslint-disable-next-line @typescript-eslint/no-floating-promises
      BrowserApi.sendMessage("updateBadge");
    }
    await this.mainContextMenuHandler?.noAccess();
    await this.systemService.clearPendingClipboard();
    await this.processReloadService.reloadProcess();
  }

  private async needsStorageReseed(userId: UserId): Promise<boolean> {
    const currentVaultTimeout = await firstValueFrom(
      this.vaultTimeoutSettingsService.getVaultTimeoutByUserId$(userId),
    );
    return currentVaultTimeout == VaultTimeoutStringType.Never ? false : true;
  }

  /**
   * Opens the popup.
   *
   * @deprecated Migrating to the browser actions service.
   */
  async openPopup() {
    const browserAction = BrowserApi.getBrowserAction();

    if ("openPopup" in browserAction && typeof browserAction.openPopup === "function") {
      await browserAction.openPopup();
      return;
    }

    if (this.platformUtilsService.isSafari()) {
      await SafariApp.sendMessageToApp("showPopover", null, true);
    }
  }

  /** Opens the `/at-risk-passwords` page within the popup */
  async openAtRisksPasswordsPage() {
    const browserAction = BrowserApi.getBrowserAction();

    try {
      // Set route of the popup before attempting to open it.
      // If the vault is locked, this won't have an effect as the auth guards will
      // redirect the user to the login page.
      await browserAction.setPopup({ popup: ExtensionPageUrls.AtRiskPasswords });

      await this.openPopup();
    } finally {
      // Reset the popup route to the default route so any subsequent
      // popup openings will not open to the at-risk-passwords page.
      await browserAction.setPopup({
        popup: ExtensionPageUrls.Index,
      });
    }
  }

  /**
   * Opens the popup to the given page
   *
   * @default ExtensionPageUrls.Index
   * @deprecated Migrating to the browser actions service.
   */
  async openTheExtensionToPage(url: ExtensionPageUrls = ExtensionPageUrls.Index) {
    const isValidUrl = Object.values(ExtensionPageUrls).includes(url);

    // If a non-defined URL is provided, return early.
    if (!isValidUrl) {
      return;
    }

    const browserAction = BrowserApi.getBrowserAction();

    try {
      // Set route of the popup before attempting to open it.
      // If the vault is locked, this won't have an effect as the auth guards will
      // redirect the user to the login page.
      await browserAction.setPopup({ popup: url });

      await this.openPopup();
    } finally {
      // Reset the popup route to the default route so any subsequent
      // popup openings will not open to the at-risk-passwords page.
      await browserAction.setPopup({
        popup: ExtensionPageUrls.Index,
      });
    }
  }

  async reseedStorage() {
    if (
      !this.platformUtilsService.isChrome() &&
      !this.platformUtilsService.isVivaldi() &&
      !this.platformUtilsService.isOpera()
    ) {
      return;
    }

    await this.storageService.fillBuffer();
  }

  async clearClipboard(clipboardValue: string, clearMs: number) {
    if (this.systemService != null) {
      await this.systemService.clearClipboard(clipboardValue, clearMs);
    }
  }

  private async fullSync(override = false) {
    const syncInternal = 6 * 60 * 60 * 1000; // 6 hours
    const lastSync = await this.syncService.getLastSync();

    let lastSyncAgo = syncInternal + 1;
    if (lastSync != null) {
      lastSyncAgo = new Date().getTime() - lastSync.getTime();
    }

    if (override || lastSyncAgo >= syncInternal) {
      await this.syncService.fullSync(override);
    }
  }

  /**
   * This function is for creating any subscriptions for the background service worker. We do this
   * here because it's important to run this during the evaluation period of the browser extension
   * service worker. If it's not done this way we risk the service worker being closed before it's
   * registered these system notification click events.
   */
  initNotificationSubscriptions() {
    const handlers: Array<{
      startsWith: string;
      handler: (event: SystemNotificationEvent) => Promise<void>;
    }> = [];

    const register = (
      startsWith: string,
      handler: (event: SystemNotificationEvent) => Promise<void>,
    ) => {
      handlers.push({ startsWith, handler });
    };

    // ======= Register All System Notification Handlers Here =======
    register(AuthServerNotificationTags.AuthRequest, (event) =>
      this.authRequestAnsweringService.handleAuthRequestNotificationClicked(event),
    );
    // ======= End Register All System Notification Handlers =======

    const streams: Observable<void>[] = handlers.map(({ startsWith, handler }) =>
      this.systemNotificationService.notificationClicked$.pipe(
        filter((event: SystemNotificationEvent): boolean => event.id.startsWith(startsWith + "_")),
        switchMap((event: SystemNotificationEvent): Observable<void> =>
          from(Promise.resolve(handler(event))),
        ),
      ),
    );

    if (streams.length > 0) {
      merge(...streams).subscribe();
    }
  }

  /**
   * Temporary solution to handle initialization of the overlay background behind a feature flag.
   * Will be reverted to instantiation within the constructor once the feature flag is removed.
   */
  async initOverlayAndTabsBackground() {
    if (
      this.overlayBackground ||
      this.tabsBackground ||
      (await firstValueFrom(this.authService.activeAccountStatus$)) ===
        AuthenticationStatus.LoggedOut
    ) {
      return;
    }

    this.credentialGeneratorService = await createCredentialGeneratorService(
      createSystemServiceProvider(
        new KeyServiceLegacyEncryptorProvider(
          this.encryptService,
          this.keyService,
          this.sdkService,
        ),
        this.stateProvider,
        this.policyService,
        buildExtensionRegistry(),
        this.logService,
        this.platformUtilsService,
        this.configService,
      ),
      createRandomizer(),
      new KeyServiceLegacyEncryptorProvider(this.encryptService, this.keyService, this.sdkService),
      this.stateProvider,
      this.i18nService,
      this.apiService,
      this.sdkService,
    );

    // LocalGeneratorHistoryService is always the correct implementation for the
    // browser extension background — there is no feature-flag branching here unlike
    // createCredentialGeneratorService.
    this.generatorHistoryService = new LocalGeneratorHistoryService(
      this.stateProvider,
      this.sdkService,
    );

    this.overlayBackground = new OverlayBackground(
      this.logService,
      this.cipherService,
      this.autofillService,
      this.authService,
      this.environmentService,
      this.domainSettingsService,
      this.autofillSettingsService,
      this.i18nService,
      this.platformUtilsService,
      this.vaultSettingsService,
      this.fido2ActiveRequestManager,
      this.inlineMenuFieldQualificationService,
      this.themeStateService,
      this.totpService,
      this.accountService,
      this.generatorHistoryService,
      this.credentialGeneratorService,
      this.autofillOrchestrator,
      this.configService,
      this.#intraprocessMessageSender,
      this.messageListener,
    );

    this.autofillBadgeUpdaterService = new AutofillBadgeUpdaterService(
      this.badgeService,
      this.accountService,
      this.cipherService,
      this.badgeSettingsService,
      this.logService,
    );

    this.clipboardNotificationBadgeUpdaterService = new ClipboardNotificationBadgeUpdaterService(
      this.badgeService,
      this.accountService,
      this.autofillSettingsService,
    );

    this.atRiskCipherUpdaterService = new AtRiskCipherBadgeUpdaterService(
      this.badgeService,
      this.accountService,
      this.cipherService,
      this.taskService,
    );

    this.tabsBackground = new TabsBackground(
      this,
      this.notificationBackground,
      this.overlayBackground,
    );

    await this.overlayBackground.init();
    await this.tabsBackground.init();
    await this.autofillBadgeUpdaterService.init();
    await this.clipboardNotificationBadgeUpdaterService.init();
    await this.atRiskCipherUpdaterService.init();
  }

  /**
   * Keykeeper: a new password for an assisted password change, from the
   * generator with the person's settings and the organization's policy. The
   * change remakes it to the site's rules itself.
   */
  private async keykeeperGeneratePassword(): Promise<string> {
    if (!this.credentialGeneratorService) {
      throw new Error("The generator isn't ready.");
    }
    const generated = await firstValueFrom(
      this.credentialGeneratorService.generate$({
        on$: concat(
          of({ source: PasswordGenerateRequestSource.Clipboard, type: Type.password }),
          NEVER,
        ),
        account$: this.accountService.activeAccount$,
      }),
    );
    return generated.credential;
  }

  /** Keykeeper: with the tab it's for, the password follows that site's own rules. */
  generatePasswordToClipboard = (tab?: chrome.tabs.Tab) => {
    // FIXME: `credentialGeneratorService` and `generatorHistoryService` are initialized in
    // `initOverlayAndTabsBackground()`, which only runs for authenticated users. Returning EMPTY
    // here preserves the pre-migration behavior (unauthenticated users could not generate passwords
    // to clipboard), but this needs intentional assessment: should clipboard generation be allowed
    // without authentication?
    if (!this.credentialGeneratorService || !this.generatorHistoryService) {
      return EMPTY;
    }

    return this.credentialGeneratorService
      .generate$({
        on$: concat(
          of({ source: PasswordGenerateRequestSource.Clipboard, type: Type.password }),
          NEVER,
        ),
        account$: this.accountService.activeAccount$,
      })
      .pipe(
        concatMap(async (found) => {
          const generated = forSiteRules(found, tab?.url);
          this.platformUtilsService.copyToClipboard(generated.credential);
          try {
            await trackGeneratedCredential(
              this.generatorHistoryService,
              this.accountService.activeAccount$,
              generated,
            );
          } catch (e) {
            this.logService.error(e);
          }
          return generated.credential;
        }),
      );
  };
}
