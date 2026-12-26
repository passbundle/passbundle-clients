import { AsyncPipe, NgTemplateOutlet } from "@angular/common";
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
  viewChild,
} from "@angular/core";
import { takeUntilDestroyed, toSignal } from "@angular/core/rxjs-interop";
import { FormBuilder, ReactiveFormsModule, Validators } from "@angular/forms";
import { combineLatest, firstValueFrom, map, Observable, of, shareReplay, switchMap } from "rxjs";

import {
  CollectionAdminService,
  OrganizationUserInviteRequest,
} from "@bitwarden/admin-console/common";
import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { OrganizationUserType } from "@bitwarden/common/admin-console/enums";
import { PermissionsApi } from "@bitwarden/common/admin-console/models/api/permissions.api";
import { CollectionAdminView } from "@bitwarden/common/admin-console/models/collections";
import { Organization } from "@bitwarden/common/admin-console/models/domain/organization";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { getUserId } from "@bitwarden/common/auth/services/account.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { getById } from "@bitwarden/common/platform/misc";
import { OrganizationId } from "@bitwarden/common/types/guid";
import {
  A11yTitleDirective,
  AsyncActionsModule,
  ButtonModule,
  CheckboxModule,
  DIALOG_DATA,
  DialogConfig,
  DialogModule,
  DialogRef,
  DialogService,
  DisclosureComponent,
  DisclosureTriggerForDirective,
  FormFieldModule,
  IconModule,
  LinkModule,
  RadioButtonModule,
  SelectModule,
  TabsModule,
  ToastService,
} from "@bitwarden/components";
import { I18nPipe } from "@bitwarden/ui-common";
import { Vfo1I18nPipe } from "@bitwarden/vault";
import { KeykeeperFamilyLinkService } from "@bitwarden/web-vault/app/keykeeper/family/family-link.service";
import {
  customRoleForm,
  customRolePermissions,
} from "@bitwarden/web-vault/app/keykeeper/organizations/custom-role";
import { KeykeeperCustomRolePermissionsComponent } from "@bitwarden/web-vault/app/keykeeper/organizations/custom-role-permissions.component";

import { GroupApiService, GroupDetailsView } from "../../../core";
import { OrganizationUserView } from "../../../core/views/organization-user.view";
import {
  AccessItemType,
  AccessItemValue,
  AccessItemView,
  AccessSelectorModule,
  CollectionPermission,
  convertToSelectionView,
  PermissionMode,
} from "../../../shared/components/access-selector";
import { MemberActionsService } from "../../services";
import { MemberDialogResult } from "../member-dialog/member-dialog.types";
import { commaSeparatedEmails } from "../member-dialog/validators/comma-separated-emails.validator";
import {
  getEmailBatchLimit,
  inputEmailLimitValidator,
  isDynamicSeatPlan,
  isSeatConstrainedEmailBatch,
} from "../member-dialog/validators/input-email-limit.validator";
import { parseCommaSeparatedEmails } from "../member-dialog/validators/parse-comma-separated-emails";
import { revokedEmailsValidator } from "../member-dialog/validators/revoked-emails.validator";

// TODO(guided-tour removal): delete this import along with the rest of the guided tour. See the
// header comment in by-link-tab-tour.component.ts for the full removal checklist.
import { ByLinkTabTourComponent } from "./by-link-tab-tour.component";
import { ByLinkTabComponent } from "./by-link-tab.component";

export interface InviteMembersDialogParams {
  organizationId: string;
  isOnSecretsManagerStandalone: boolean;
  occupiedSeatCount: number;
  allOrganizationUsers: OrganizationUserView[];
  // TODO(guided-tour removal): delete this field along with the rest of the guided tour. See the
  // header comment in by-link-tab-tour.component.ts for the full removal checklist.
  showCoachMarks?: boolean;
}

@Component({
  standalone: true,
  selector: "app-invite-members-dialog",
  templateUrl: "invite-members-dialog.component.html",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    A11yTitleDirective,
    AccessSelectorModule,
    AsyncActionsModule,
    AsyncPipe,
    ButtonModule,
    ByLinkTabComponent,
    // TODO(guided-tour removal): remove this entry along with the rest of the guided tour. See
    // the header comment in by-link-tab-tour.component.ts for the full removal checklist.
    ByLinkTabTourComponent,
    CheckboxModule,
    DialogModule,
    DisclosureComponent,
    DisclosureTriggerForDirective,
    FormFieldModule,
    I18nPipe,
    LinkModule,
    NgTemplateOutlet,
    RadioButtonModule,
    ReactiveFormsModule,
    SelectModule,
    TabsModule,
    IconModule,
    Vfo1I18nPipe,
    // Keykeeper
    KeykeeperCustomRolePermissionsComponent,
  ],
})
export class InviteMembersDialogComponent {
  protected readonly params = inject<InviteMembersDialogParams>(DIALOG_DATA);
  private readonly dialogRef = inject<DialogRef<MemberDialogResult>>(DialogRef);
  private readonly i18nService = inject(I18nService);
  private readonly formBuilder = inject(FormBuilder);
  private readonly collectionAdminService = inject(CollectionAdminService);
  private readonly groupService = inject(GroupApiService);
  private readonly accountService = inject(AccountService);
  private readonly organizationService = inject(OrganizationService);
  private readonly toastService = inject(ToastService);
  private readonly memberActionsService = inject(MemberActionsService);
  private readonly familyLinks = inject(KeykeeperFamilyLinkService);

  private readonly byLinkTab = viewChild(ByLinkTabComponent);

  protected readonly organizationUserType = OrganizationUserType;
  protected readonly PermissionMode = PermissionMode;
  protected readonly isOnSecretsManagerStandalone = this.params.isOnSecretsManagerStandalone;
  // TODO(guided-tour removal): change back to `signal(0)`, dropping the `showCoachMarks`
  // ternary. See the header comment in by-link-tab-tour.component.ts for the full removal
  // checklist.
  protected readonly selectedTabIndex = signal(this.params.showCoachMarks ? 1 : 0);
  protected readonly moreSettingsOpen = signal(false);

  protected byLinkTabDirty(): boolean {
    return this.byLinkTab()?.form.dirty ?? false;
  }

  protected get byLinkTabHasUrl$(): Observable<boolean> {
    return this.byLinkTab()?.hasInviteLinkUrl$ ?? of(false);
  }

  readonly copyLink = async () => {
    await this.byLinkTab()?.copyLink();
  };

  readonly deactivateLink = async () => {
    await this.byLinkTab()?.deactivateLink();
  };

  // TODO(guided-tour removal): delete this method along with the rest of the guided tour. See
  // the header comment in by-link-tab-tour.component.ts for the full removal checklist.
  protected finishTour(): void {
    this.close(MemberDialogResult.Canceled);
  }

  protected readonly formGroup = this.formBuilder.group({
    emails: [""],
    type: OrganizationUserType.User,
    accessSecretsManager: this.params.isOnSecretsManagerStandalone,
    access: [[] as AccessItemValue[]],
    groups: [[] as AccessItemValue[]],
  });

  /**
   * Keykeeper: the custom role's permissions, every one our server enforces,
   * offered together (custom-role.ts).
   */
  protected readonly permissionsGroup = customRoleForm(this.formBuilder);

  protected readonly organization$: Observable<Organization> =
    this.accountService.activeAccount$.pipe(
      getUserId,
      switchMap((userId) => this.organizationService.organizations$(userId)),
      getById(this.params.organizationId),
      map((organization) => {
        if (organization == null) {
          throw new Error("Organization not found");
        }
        return organization;
      }),
      shareReplay({ refCount: true, bufferSize: 1 }),
    );

  protected readonly allowAdminAccessToAllCollectionItems$: Observable<boolean> =
    this.organization$.pipe(
      map((organization) => organization.allowAdminAccessToAllCollectionItems),
    );

  protected readonly canAssignAccessToAnyCollection$: Observable<boolean> = combineLatest([
    this.organization$,
    this.allowAdminAccessToAllCollectionItems$,
  ]).pipe(
    map(
      ([org, allowAdminAccessToAllCollectionItems]) =>
        org.canEditAnyCollection ||
        (org.permissions.manageUsers && allowAdminAccessToAllCollectionItems),
    ),
  );

  protected readonly remainingSeats$: Observable<number> = this.organization$.pipe(
    map((organization) => organization.seats - this.params.occupiedSeatCount),
  );

  protected readonly emailBatchLimit$: Observable<number> = this.organization$.pipe(
    map((organization) => getEmailBatchLimit(organization, this.params.occupiedSeatCount)),
  );

  protected readonly isDynamicSeatPlan$: Observable<boolean> = this.organization$.pipe(
    map((organization) => isDynamicSeatPlan(organization.productTierType)),
  );

  private readonly groups$: Observable<GroupDetailsView[]> = this.organization$.pipe(
    switchMap((organization) =>
      organization.useGroups
        ? this.groupService.getAllDetails(this.params.organizationId)
        : of([] as GroupDetailsView[]),
    ),
  );

  private readonly collections$ = this.accountService.activeAccount$.pipe(
    getUserId,
    switchMap((userId) =>
      this.collectionAdminService.collectionAdminViews$(this.params.organizationId, userId),
    ),
  );

  protected readonly groupAccessItems$: Observable<AccessItemView[]> = this.groups$.pipe(
    map((groups) => groups.map((g) => mapGroupToAccessItemView(g))),
  );

  protected readonly collectionAccessItems$: Observable<AccessItemView[]> = combineLatest([
    this.collections$,
    this.organization$,
  ]).pipe(
    map(([collections, organization]) =>
      collections
        .map((c) => mapCollectionToAccessItemView(c, organization))
        .filter((item) => !item.readonly),
    ),
    // Keykeeper: one list for the dialog, so the shared folders the selector
    // shows are the ones a family's folder was chosen from, already there
    // when it appears (chooseFamilyFolder). A list that loaded again for it
    // would start empty, and the selector would drop the choice.
    shareReplay({ refCount: true, bufferSize: 1 }),
  );
  protected readonly collectionAccessItems = toSignal(this.collectionAccessItems$, {
    initialValue: [] as AccessItemView[],
  });

  private readonly formTypeValue = toSignal(this.formGroup.controls.type.valueChanges, {
    initialValue: this.formGroup.value.type ?? OrganizationUserType.User,
  });
  protected readonly customUserTypeSelected = computed(
    () => this.formTypeValue() === OrganizationUserType.Custom,
  );

  /**
   * Keykeeper: a family's shared folder, the one its invite link gives (the
   * folder the link names, or else its first by name, as the link's card
   * picks), chosen with Can edit, so someone invited by email gets what someone
   * who joins with the link gets. In an organization that isn't a family,
   * nothing is chosen. See DESIGN.md, "A family's invite link".
   */
  private readonly familyFolderChosen: Promise<void>;
  /**
   * Keykeeper: the selector shows once a family's folder is chosen, or there's
   * none to choose. Before its folders load, it would drop the choice.
   */
  protected readonly sharedFoldersReady = signal(false);

  constructor() {
    this.organization$.pipe(takeUntilDestroyed()).subscribe((organization) => {
      this.setFormValidators(organization);
    });
    this.familyFolderChosen = this.chooseFamilyFolder();
  }

  private async chooseFamilyFolder(): Promise<void> {
    try {
      // The server answers null for an organization that isn't a family.
      const link = await this.familyLinks.get(this.params.organizationId);
      if (link == null) {
        return;
      }
      const folders = await firstValueFrom(this.collectionAccessItems$);
      const folder =
        folders.find((f) => f.id === link.collectionId) ??
        [...folders].sort((a, b) => a.labelName.localeCompare(b.labelName))[0];
      if (folder == null) {
        return;
      }
      const access = this.formGroup.controls.access;
      if (!access.dirty && (access.value ?? []).length === 0) {
        access.setValue([
          { id: folder.id, type: AccessItemType.Collection, permission: CollectionPermission.Edit },
        ]);
      }
    } catch {
      // Without the family's folder, none is chosen.
    } finally {
      this.sharedFoldersReady.set(true);
    }
  }

  private setFormValidators(organization: Organization) {
    const batchLimit = getEmailBatchLimit(organization, this.params.occupiedSeatCount);
    const seatConstrained = isSeatConstrainedEmailBatch(
      organization,
      this.params.occupiedSeatCount,
    );

    const emailsControlValidators = [
      Validators.required,
      commaSeparatedEmails,
      inputEmailLimitValidator(
        batchLimit,
        (maxEmailsCount: number) =>
          this.i18nService.t(
            seatConstrained ? "tooManyEmailsForRemainingSeats" : "tooManyEmails",
            maxEmailsCount,
          ),
        this.params.allOrganizationUsers.map((u) => u.email),
      ),
      revokedEmailsValidator(
        this.params.allOrganizationUsers,
        this.i18nService.t("revokedEmailError"),
      ),
    ];

    const emailsControl = this.formGroup.get("emails");
    emailsControl?.setValidators(emailsControlValidators);
    emailsControl?.updateValueAndValidity();
  }

  private setRequestPermissions(clearPermissions: boolean): PermissionsApi {
    if (clearPermissions) {
      return new PermissionsApi();
    }
    // Keykeeper: our permissions as checked, never upstream's "Manage all
    // collections" (custom-role.ts).
    return customRolePermissions(this.permissionsGroup.getRawValue());
  }

  private async handleInviteUsers(organizationId: OrganizationId) {
    const emails = [...new Set(parseCommaSeparatedEmails(this.formGroup.value.emails))];
    const type = this.formGroup.value.type ?? OrganizationUserType.User;
    const groups = (this.formGroup.value.groups ?? []).map((m) => m.id);
    const accessSecretsManager = this.formGroup.value.accessSecretsManager ?? false;
    const permissions = this.setRequestPermissions(type !== OrganizationUserType.Custom);
    const collections = (this.formGroup.value.access ?? [])
      .filter((v) => v.type === AccessItemType.Collection)
      .map(convertToSelectionView);

    const request: OrganizationUserInviteRequest = new OrganizationUserInviteRequest({
      emails,
      type,
      groups,
      accessSecretsManager,
      permissions,
      collections,
    });

    const result = await this.memberActionsService.invite(organizationId, request);

    if (result.success === false) {
      this.toastService.showToast({ variant: "error", message: result.error });
      return;
    }

    this.toastService.showToast({
      variant: "success",
      message: this.i18nService.t("invitedUsers"),
    });
    this.close(MemberDialogResult.Saved);
  }

  readonly submit = async () => {
    this.formGroup.markAllAsTouched();

    if (this.formGroup.invalid) {
      return;
    }
    // Keykeeper: a family's folder is chosen before anything is sent.
    await this.familyFolderChosen;

    const organization = await firstValueFrom(this.organization$);

    if (!organization.useCustomPermissions && this.customUserTypeSelected()) {
      this.toastService.showToast({
        variant: "error",
        message: this.i18nService.t("customNonEnterpriseError"),
      });
      return;
    }

    await this.handleInviteUsers(organization.id);
  };

  protected cancel() {
    this.close(MemberDialogResult.Canceled);
  }

  private close(result: MemberDialogResult) {
    void this.dialogRef.close(result);
  }

  static readonly open = (
    dialogService: DialogService,
    config: DialogConfig<InviteMembersDialogParams>,
  ) =>
    dialogService.open<MemberDialogResult, InviteMembersDialogParams>(
      InviteMembersDialogComponent,
      config,
    );
}

function mapCollectionToAccessItemView(
  collection: CollectionAdminView,
  organization: Organization,
): AccessItemView {
  return {
    type: AccessItemType.Collection,
    id: collection.id,
    labelName: collection.name,
    listName: collection.name,
    readonly: !collection.canEditUserAccess(organization),
  };
}

function mapGroupToAccessItemView(group: GroupDetailsView): AccessItemView {
  return {
    type: AccessItemType.Group,
    id: group.id,
    labelName: group.name,
    listName: group.name,
  };
}
