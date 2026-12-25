// bit-dialog uses IntersectionObserver, which isn't available in jsdom.
global.IntersectionObserver = jest.fn().mockImplementation(() => ({
  observe: jest.fn(),
  unobserve: jest.fn(),
  disconnect: jest.fn(),
})) as any;

import { ComponentFixture, TestBed } from "@angular/core/testing";
import { mock, MockProxy } from "jest-mock-extended";
import { Observable, of, Subject } from "rxjs";

import { CollectionAdminService } from "@bitwarden/admin-console/common";
import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { OrganizationUserType } from "@bitwarden/common/admin-console/enums";
import { Organization } from "@bitwarden/common/admin-console/models/domain/organization";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { ProductTierType } from "@bitwarden/common/billing/enums";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { OrganizationId, UserId } from "@bitwarden/common/types/guid";
import { DIALOG_DATA, DialogRef, ToastService } from "@bitwarden/components";
import { Vfo1TerminologyService } from "@bitwarden/vault";
import {
  FamilyLinkView,
  KeykeeperFamilyLinkService,
} from "@bitwarden/web-vault/app/keykeeper/family/family-link.service";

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

/** A shared folder the person inviting may give access to. */
function folder(id: string, name: string) {
  return { id, name, canEditUserAccess: () => true };
}

/** The family's link as the server answers its owners and admins. */
function familyLink(collectionId: string | null): FamilyLinkView {
  return {
    on: false,
    live: false,
    automatic: false,
    expiresAt: null,
    madeAt: null,
    madeBy: null,
    collectionId,
    sealed: null,
    joins: [],
  };
}

async function createComponent(
  options: {
    // The server's answer to the family link question: null for an organization that isn't a family.
    familyLink?: FamilyLinkView | null;
    folders?: ReturnType<typeof folder>[];
    /** The shared folders as they load, when they come after the dialog opens. */
    folders$?: Observable<ReturnType<typeof folder>[]>;
  } = {},
): Promise<Harness> {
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
  collectionAdminService.collectionAdminViews$.mockReturnValue(
    (options.folders$ ?? of(options.folders ?? [])) as any,
  );

  const familyLinks = mock<KeykeeperFamilyLinkService>();
  familyLinks.get.mockResolvedValue(options.familyLink ?? null);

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
      { provide: KeykeeperFamilyLinkService, useValue: familyLinks },
      {
        provide: Vfo1TerminologyService,
        useValue: { enabled: () => true, iconClass: (icon: string) => icon },
      },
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
  });

  // Keykeeper: someone invited to a family by email gets the family's shared
  // folder, Can edit, as someone who joins with its invite link does
  // (DESIGN.md, "A family's invite link"). A business's shared folders are in
  // view too, with none chosen: what someone can open isn't a detail.
  describe("a family's shared folder", () => {
    function sentFolders(memberActionsService: MockProxy<MemberActionsService>) {
      return memberActionsService.invite.mock.calls[0][1].collections.map((c: any) => ({
        id: c.id,
        readOnly: c.readOnly,
        hidePasswords: c.hidePasswords,
        manage: c.manage,
      }));
    }

    it("gives the family's folder, Can edit, when nothing else is chosen", async () => {
      const { component, memberActionsService } = await createComponent({
        familyLink: familyLink(null),
        folders: [folder("col-1", "Default shared folder")],
      });

      setEmails(component, "maria@rivera-home.test");
      await component.submit();

      expect(sentFolders(memberActionsService)).toEqual([
        { id: "col-1", readOnly: false, hidePasswords: false, manage: false },
      ]);
    });

    it("gives the folder the family's link names, or else its first by name", async () => {
      const named = await createComponent({
        familyLink: familyLink("col-2"),
        folders: [folder("col-1", "Alpha"), folder("col-2", "Rivera Family")],
      });
      setEmails(named.component, "maria@rivera-home.test");
      await named.component.submit();
      expect(sentFolders(named.memberActionsService).map((f: any) => f.id)).toEqual(["col-2"]);

      TestBed.resetTestingModule();
      const first = await createComponent({
        familyLink: familyLink("gone"),
        folders: [folder("col-2", "Zoo"), folder("col-1", "Alpha")],
      });
      setEmails(first.component, "maria@rivera-home.test");
      await first.component.submit();
      expect(sentFolders(first.memberActionsService).map((f: any) => f.id)).toEqual(["col-1"]);
    });

    it("shows the folder outside More settings, with nothing left there to open", async () => {
      const { fixture } = await createComponent({
        familyLink: familyLink(null),
        folders: [folder("col-1", "Default shared folder")],
      });
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      const element: HTMLElement = fixture.nativeElement;
      expect(element.querySelectorAll("bit-access-selector")).toHaveLength(1);
      expect(element.querySelector("bit-disclosure")).toBeNull();
      expect(element.textContent).not.toContain("moreSettings");
    });

    // The dialog opens before the family's folders load, as it does in the
    // web vault: the folder chosen once they load stays chosen in the dialog.
    it("keeps the folder chosen when the folders load after the dialog opens", async () => {
      const folders = new Subject<ReturnType<typeof folder>[]>();
      const { fixture, component, memberActionsService } = await createComponent({
        familyLink: familyLink(null),
        folders$: folders,
      });
      fixture.detectChanges();
      await fixture.whenStable();

      folders.next([folder("col-1", "Default shared folder")]);
      await (component as any).familyFolderChosen;
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(fixture.nativeElement.textContent).toContain("Default shared folder");
      setEmails(component, "maria@rivera-home.test");
      await component.submit();

      expect(sentFolders(memberActionsService)).toEqual([
        { id: "col-1", readOnly: false, hidePasswords: false, manage: false },
      ]);
    });

    it("leaves the folder out when the inviter takes it out", async () => {
      const { component, memberActionsService } = await createComponent({
        familyLink: familyLink(null),
        folders: [folder("col-1", "Default shared folder")],
      });
      await (component as any).familyFolderChosen;
      const access = (component as any).formGroup.controls.access;
      access.setValue([]);
      access.markAsDirty();

      setEmails(component, "maria@rivera-home.test");
      await component.submit();

      expect(sentFolders(memberActionsService)).toEqual([]);
    });

    it("shows a business's shared folders in the dialog itself, with none chosen", async () => {
      const { fixture, component, memberActionsService } = await createComponent({
        familyLink: null,
        folders: [folder("col-1", "Everyone")],
      });
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      const element: HTMLElement = fixture.nativeElement;
      expect(element.querySelectorAll("bit-access-selector")).toHaveLength(1);
      expect(element.querySelector("bit-disclosure")).toBeNull();
      expect(element.textContent).not.toContain("moreSettings");

      setEmails(component, "dana@lakeside.test");
      await component.submit();

      expect(sentFolders(memberActionsService)).toEqual([]);
    });
  });
});
