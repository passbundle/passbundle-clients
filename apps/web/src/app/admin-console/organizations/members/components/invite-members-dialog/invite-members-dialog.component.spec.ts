import { ComponentFixture, TestBed } from "@angular/core/testing";
import { mock, MockProxy } from "jest-mock-extended";
import { of } from "rxjs";

import { CollectionAdminService } from "@bitwarden/admin-console/common";
import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { OrganizationUserType } from "@bitwarden/common/admin-console/enums";
import { Organization } from "@bitwarden/common/admin-console/models/domain/organization";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { ProductTierType } from "@bitwarden/common/billing/enums";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { OrganizationId, UserId } from "@bitwarden/common/types/guid";
import { DIALOG_DATA, DialogRef, ToastService } from "@bitwarden/components";

import { GroupApiService } from "../../../core";
import { MemberActionsService } from "../../services";

import {
  InviteMembersDialogComponent,
  InviteMembersDialogParams,
} from "./invite-members-dialog.component";

const ORG_ID = "org-1" as OrganizationId;
const USER_ID = "user-1" as UserId;

interface Harness {
  fixture: ComponentFixture<InviteMembersDialogComponent>;
  component: InviteMembersDialogComponent;
  memberActionsService: MockProxy<MemberActionsService>;
}

async function createComponent(): Promise<Harness> {
  const organization = Object.assign(new Organization(), {
    id: ORG_ID,
    seats: 100,
    productTierType: ProductTierType.Enterprise,
    useGroups: false,
    useCustomPermissions: true,
  });

  const organizationService = mock<OrganizationService>();
  organizationService.organizations$.mockReturnValue(of([organization]));

  const accountService = mock<AccountService>();
  accountService.activeAccount$ = of({ id: USER_ID } as any);

  const collectionAdminService = mock<CollectionAdminService>();
  collectionAdminService.collectionAdminViews$.mockReturnValue(of([]));

  const i18nService = mock<I18nService>();
  i18nService.t.mockImplementation((key) => key);

  const memberActionsService = mock<MemberActionsService>();
  memberActionsService.invite.mockResolvedValue({ success: true });

  const params: InviteMembersDialogParams = {
    organizationId: ORG_ID,
    isOnSecretsManagerStandalone: false,
    occupiedSeatCount: 0,
    allOrganizationUsers: [],
  };

  await TestBed.configureTestingModule({
    imports: [InviteMembersDialogComponent],
    providers: [
      { provide: DIALOG_DATA, useValue: params },
      { provide: DialogRef, useValue: mock<DialogRef>() },
      { provide: I18nService, useValue: i18nService },
      { provide: CollectionAdminService, useValue: collectionAdminService },
      { provide: GroupApiService, useValue: mock<GroupApiService>() },
      { provide: AccountService, useValue: accountService },
      { provide: OrganizationService, useValue: organizationService },
      { provide: ToastService, useValue: mock<ToastService>() },
      { provide: MemberActionsService, useValue: memberActionsService },
    ],
  }).compileComponents();

  const fixture = TestBed.createComponent(InviteMembersDialogComponent);

  return { fixture, component: fixture.componentInstance, memberActionsService };
}

/** Reaches past `protected` the way the template does, to drive the emails control. */
function setEmails(component: InviteMembersDialogComponent, emails: string) {
  (component as any).formGroup.controls.emails.setValue(emails);
}

function invitedEmails(memberActionsService: MockProxy<MemberActionsService>): string[] {
  return memberActionsService.invite.mock.calls[0][1].emails;
}

describe("InviteMembersDialogComponent", () => {
  describe("submit", () => {
    it("sends the entered emails", async () => {
      const { component, memberActionsService } = await createComponent();

      setEmails(component, "user@bitwarden.com, user1@bitwarden.com");
      await component.submit();

      expect(invitedEmails(memberActionsService)).toEqual([
        "user@bitwarden.com",
        "user1@bitwarden.com",
      ]);
    });

    // A trailing comma is a common typo. Sending the resulting empty entry to the server fails the
    // whole invite with "Invalid Model State", so it's dropped instead.
    it("drops the empty entry left by a trailing comma", async () => {
      const { component, memberActionsService } = await createComponent();

      setEmails(component, "user@bitwarden.com, user1@bitwarden.com,");
      await component.submit();

      expect(invitedEmails(memberActionsService)).toEqual([
        "user@bitwarden.com",
        "user1@bitwarden.com",
      ]);
    });

    it("drops empty entries left by stray commas anywhere in the input", async () => {
      const { component, memberActionsService } = await createComponent();

      setEmails(component, ", user@bitwarden.com,, user1@bitwarden.com , ");
      await component.submit();

      expect(invitedEmails(memberActionsService)).toEqual([
        "user@bitwarden.com",
        "user1@bitwarden.com",
      ]);
    });

    // Keykeeper: every permission our server enforces, together, and never
    // upstream's "Manage all collections" (DESIGN.md, "Roles and permissions").
    it("sends a custom role's permissions as checked", async () => {
      const { component, memberActionsService } = await createComponent();

      setEmails(component, "poc@example.test");
      (component as any).formGroup.controls.type.setValue(OrganizationUserType.Custom);
      (component as any).permissionsGroup.patchValue({
        manageUsers: true,
        manageGroups: true,
        keykeeperManageCollections: true,
      });
      await component.submit();

      const request = memberActionsService.invite.mock.calls[0][1];
      expect(request.type).toBe(OrganizationUserType.Custom);
      expect(request.permissions).toMatchObject({
        manageUsers: true,
        manageGroups: true,
        keykeeperManageCollections: true,
        createNewCollections: true,
        editAnyCollection: false,
        deleteAnyCollection: false,
        keykeeperAccessAllItems: false,
      });
    });

    it("does not invite when the input holds nothing but commas", async () => {
      const { component, memberActionsService } = await createComponent();

      setEmails(component, ",,");
      await component.submit();

      expect(memberActionsService.invite).not.toHaveBeenCalled();
    });

    // Keykeeper: a name with each email, one person per line, which the
    // invitation's link and sign-up page fill in (DESIGN.md, "Joining
    // without typing or clicking (D60)").
    it("sends each person's name with their email, one person per line", async () => {
      const { component, memberActionsService } = await createComponent();

      setEmails(
        component,
        "Alice Kim, alice@example.test\nbob@example.test\nCarol Diaz <carol@example.test>",
      );
      await component.submit();

      const request = memberActionsService.invite.mock.calls[0][1];
      expect(request.emails).toEqual([
        "alice@example.test",
        "bob@example.test",
        "carol@example.test",
      ]);
      expect(request.keykeeperNames).toEqual({
        "alice@example.test": "Alice Kim",
        "carol@example.test": "Carol Diaz",
      });
    });

    it("reads rows pasted from a spreadsheet", async () => {
      const { component, memberActionsService } = await createComponent();

      setEmails(component, "Alice\tKim\talice@example.test\r\nBob\tLee\tbob@example.test\r\n");
      await component.submit();

      const request = memberActionsService.invite.mock.calls[0][1];
      expect(request.emails).toEqual(["alice@example.test", "bob@example.test"]);
      expect(request.keykeeperNames).toEqual({
        "alice@example.test": "Alice Kim",
        "bob@example.test": "Bob Lee",
      });
    });

    it("sends no names when none were given", async () => {
      const { component, memberActionsService } = await createComponent();

      setEmails(component, "user@bitwarden.com, user1@bitwarden.com");
      await component.submit();

      expect(memberActionsService.invite.mock.calls[0][1].keykeeperNames).toBeUndefined();
    });

    it("does not invite when a line has a name and more than one email", async () => {
      const { component, memberActionsService } = await createComponent();

      setEmails(component, "Alice Kim, alice@example.test, bob@example.test");
      await component.submit();

      expect(memberActionsService.invite).not.toHaveBeenCalled();
      expect((component as any).formGroup.controls.emails.errors).toMatchObject({
        keykeeperInviteNames: {
          message:
            "Put each person with a name on a line of their own: Alice Kim, alice@example.test, bob@example.test",
        },
      });
    });
  });
});
