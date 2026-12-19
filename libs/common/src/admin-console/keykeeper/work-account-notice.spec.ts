import { mock } from "jest-mock-extended";
import { of } from "rxjs";

import { FakeStateProvider, mockAccountServiceWith } from "../../../spec";
import { UserId } from "../../types/guid";
import { OrganizationService } from "../abstractions/organization/organization.service.abstraction";
import { PolicyService } from "../abstractions/policy/policy.service.abstraction";
import { PolicyType } from "../enums";
import { CollectionTypes } from "../models/collections/collection";
import { Organization } from "../models/domain/organization";
import { Policy } from "../models/domain/policy";

import {
  KeykeeperWorkAccountNotice,
  WORK_ACCOUNT_NOTICE_SEEN,
  workAccountSentence,
} from "./work-account-notice";

const USER = "user-1" as UserId;

function organization(id: string, name: string, mspName: string | null = null): Organization {
  return Object.assign(new Organization(), { id, name, keykeeperMspName: mspName });
}

function policy(organizationId: string, enabled = true): Policy {
  return Object.assign(new Policy(), {
    organizationId,
    type: PolicyType.OrganizationDataOwnership,
    enabled,
  });
}

// DESIGN.md, "Work and personal", "Saying plainly what's the company's".
describe("saying plainly what's the company's", () => {
  it("names the organization alone, in the design's words", () => {
    expect(workAccountSentence("Harbor Dental")).toBe(
      "Admins at Harbor Dental can see everything in this work account, your own folder included. Keep personal passwords in a personal account, which Harbor Dental can never see.",
    );
  });

  it("names the organization and its MSP, in the design's words", () => {
    expect(workAccountSentence("Harbor Dental", "Northwind IT")).toBe(
      "Admins at Harbor Dental and staff at Northwind IT can see everything in this work account, your own folder included. Keep personal passwords in a personal account, which neither can ever see.",
    );
    expect(workAccountSentence("Harbor Dental", " ")).toBe(workAccountSentence("Harbor Dental"));
  });

  describe("once after unlocking", () => {
    let state: FakeStateProvider;
    let organizationService: ReturnType<typeof mock<OrganizationService>>;
    let policyService: ReturnType<typeof mock<PolicyService>>;
    let sut: KeykeeperWorkAccountNotice;

    beforeEach(() => {
      const accountService = mockAccountServiceWith(USER);
      state = new FakeStateProvider(accountService);
      organizationService = mock<OrganizationService>();
      policyService = mock<PolicyService>();
      organizationService.organizations$.mockReturnValue(
        of([
          organization("family", "Lopez Family"),
          organization("harbor", "Harbor Dental", "Northwind IT"),
        ]),
      );
      policyService.policies$.mockReturnValue(of([policy("family", false), policy("harbor")]));
      sut = new KeykeeperWorkAccountNotice(
        accountService,
        organizationService,
        policyService,
        state,
      );
    });

    it("says it for an organization with Remove individual vault on, with its MSP", async () => {
      await expect(sut.next()).resolves.toEqual({
        organizationId: "harbor",
        sentence: workAccountSentence("Harbor Dental", "Northwind IT"),
      });
    });

    it("says nothing for an organization without the policy", async () => {
      policyService.policies$.mockReturnValue(of([policy("family", false)]));
      await expect(sut.next()).resolves.toBeNull();
    });

    it("says it once per account and organization, and remembers it on the device", async () => {
      await sut.ok("harbor");
      await expect(sut.next()).resolves.toBeNull();
      expect(
        state.singleUser.getFake(USER, WORK_ACCOUNT_NOTICE_SEEN).nextMock,
      ).toHaveBeenCalledWith(["harbor"]);
      // A second organization with the policy still gets its own.
      organizationService.organizations$.mockReturnValue(
        of([organization("harbor", "Harbor Dental"), organization("bakery", "Bakery")]),
      );
      policyService.policies$.mockReturnValue(of([policy("harbor"), policy("bakery")]));
      await expect(sut.next()).resolves.toEqual({
        organizationId: "bakery",
        sentence: workAccountSentence("Bakery"),
      });
    });

    it("puts the line on the person's own folder, and on no other", async () => {
      const sentence = workAccountSentence("Harbor Dental", "Northwind IT");
      await expect(
        sut.ownFolderSentence({
          organizationId: "harbor",
          type: CollectionTypes.DefaultUserCollection,
        }),
      ).resolves.toBe(sentence);
      await expect(
        sut.ownFolderSentence({
          organizationId: "harbor",
          type: CollectionTypes.DefaultUserCollection,
          defaultUserCollectionEmail: "bo@harbor-dental.example",
        }),
      ).resolves.toBeNull();
      await expect(
        sut.ownFolderSentence({ organizationId: "harbor", type: CollectionTypes.SharedCollection }),
      ).resolves.toBeNull();
      await expect(
        sut.ownFolderSentence({
          organizationId: "family",
          type: CollectionTypes.DefaultUserCollection,
        }),
      ).resolves.toBeNull();
      await expect(sut.ownFolderSentence(null)).resolves.toBeNull();
    });
  });
});
