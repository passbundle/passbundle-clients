import { ProductTierType } from "../../../billing/enums/product-tier-type.enum";
import { OrganizationUserStatusType, OrganizationUserType } from "../../enums";
import { ORGANIZATIONS } from "../../services/organization/organization.state";
import { Organization } from "../domain/organization";
import { ProfileOrganizationResponse } from "../response/profile-organization.response";

import { OrganizationData } from "./organization.data";

describe("ORGANIZATIONS state", () => {
  const sut = ORGANIZATIONS;

  it("should deserialize JSON string to proper object", async () => {
    const expectedResult: Record<string, OrganizationData> = {
      "1": {
        id: "id",
        name: "name",
        status: OrganizationUserStatusType.Invited,
        type: OrganizationUserType.Owner,
        enabled: false,
        usePolicies: false,
        useGroups: false,
        useDirectory: false,
        useEvents: false,
        useTotp: false,
        use2fa: false,
        useApi: false,
        useSso: false,
        useKeyConnector: false,
        useScim: false,
        useCustomPermissions: false,
        useResetPassword: false,
        useSecretsManager: false,
        usePasswordManager: false,
        usePam: false,
        useActivateAutofillPolicy: false,
        useAutomaticUserConfirmation: false,
        selfHost: false,
        usersGetPremium: false,
        seats: 0,
        maxCollections: 0,
        ssoBound: false,
        identifier: "identifier",
        permissions: undefined,
        resetPasswordEnrolled: false,
        userId: "userId",
        organizationUserId: "organizationUserId",
        hasPublicAndPrivateKeys: false,
        providerId: "providerId",
        providerName: "providerName",
        isProviderUser: false,
        isMember: false,
        familySponsorshipFriendlyName: "fsfn",
        familySponsorshipAvailable: false,
        productTierType: ProductTierType.Free,
        keyConnectorEnabled: false,
        keyConnectorUrl: "kcu",
        accessSecretsManager: false,
        limitCollectionCreation: false,
        limitCollectionDeletion: false,
        limitItemDeletion: false,
        allowAdminAccessToAllCollectionItems: false,
        familySponsorshipLastSyncDate: new Date(),
        userIsClaimedByOrganization: false,
        useAccessIntelligence: false,
        useOrganizationDomains: false,
        useAdminSponsoredFamilies: false,
        isAdminInitiated: false,
        ssoEnabled: false,
        ssoMemberDecryptionType: undefined,
        useDisableSMAdsForUsers: false,
        usePhishingBlocker: false,
        keykeeperPasswordChange: true,
        keykeeperBrowserAutofill: "off",
        keykeeperFromMsp: true,
        useMyItems: false,
        useInviteLinks: false,
      },
    };
    const result = sut.deserializer(JSON.parse(JSON.stringify(expectedResult)));
    expect(result).toEqual(expectedResult);
  });
});

// Keykeeper: the server says which memberships came from an MSP (DESIGN.md, "MSP console").
describe("a membership that came from an MSP", () => {
  function fromProfile(answer: Record<string, unknown>) {
    const data = new OrganizationData(new ProfileOrganizationResponse({ id: "org", ...answer }), {
      isMember: true,
      isProviderUser: false,
    });
    // The way it comes back out of the stored state.
    return new Organization(OrganizationData.fromJSON(JSON.parse(JSON.stringify(data))));
  }

  it("is known from the server's answer", () => {
    expect(fromProfile({ keykeeperFromMsp: true }).keykeeperFromMsp).toBe(true);
    expect(fromProfile({ keykeeperFromMsp: false }).keykeeperFromMsp).toBe(false);
  });

  it("is nobody on a server that doesn't say", () => {
    expect(fromProfile({}).keykeeperFromMsp).toBe(false);
  });

  it("takes nothing but a plain yes for one", () => {
    expect(fromProfile({ keykeeperFromMsp: "true" }).keykeeperFromMsp).toBe(false);
    expect(fromProfile({ keykeeperFromMsp: 1 }).keykeeperFromMsp).toBe(false);
    expect(fromProfile({ keykeeperFromMsp: null }).keykeeperFromMsp).toBe(false);
  });
});

// Keykeeper: the organization's email domains and work sites, for the classifier on the device
// (DESIGN.md, "Work and personal").
describe("an organization's email domains and work sites", () => {
  function fromProfile(answer: Record<string, unknown>) {
    const data = new OrganizationData(new ProfileOrganizationResponse({ id: "org", ...answer }), {
      isMember: true,
      isProviderUser: false,
    });
    return new Organization(OrganizationData.fromJSON(JSON.parse(JSON.stringify(data))));
  }

  it("are kept as the server sends them", () => {
    const org = fromProfile({
      keykeeperEmailDomains: ["harbor-dental.example"],
      keykeeperWorkSites: ["intuit.com", "dentalsupply.example"],
    });
    expect(org.keykeeperEmailDomains).toEqual(["harbor-dental.example"]);
    expect(org.keykeeperWorkSites).toEqual(["intuit.com", "dentalsupply.example"]);
  });

  it("are none on a server that doesn't say, and nothing but text counts", () => {
    expect(fromProfile({}).keykeeperEmailDomains).toEqual([]);
    expect(fromProfile({}).keykeeperWorkSites).toEqual([]);
    expect(fromProfile({ keykeeperWorkSites: "intuit.com" }).keykeeperWorkSites).toEqual([]);
    expect(
      fromProfile({ keykeeperWorkSites: ["intuit.com", 7, null, " "] }).keykeeperWorkSites,
    ).toEqual(["intuit.com"]);
  });
});

// Keykeeper: the MSP that manages the organization, for the sentence on what a work account's
// contents are (DESIGN.md, "Saying plainly what's the company's").
describe("an organization's MSP, by name", () => {
  function fromProfile(answer: Record<string, unknown>) {
    const data = new OrganizationData(new ProfileOrganizationResponse({ id: "org", ...answer }), {
      isMember: true,
      isProviderUser: false,
    });
    return new Organization(OrganizationData.fromJSON(JSON.parse(JSON.stringify(data))));
  }

  it("is kept as the server sends it", () => {
    expect(fromProfile({ keykeeperMspName: "Northwind IT" }).keykeeperMspName).toBe("Northwind IT");
  });

  it("is none on a server that doesn't say, or for anything but a name", () => {
    expect(fromProfile({}).keykeeperMspName).toBeNull();
    expect(fromProfile({ keykeeperMspName: null }).keykeeperMspName).toBeNull();
    expect(fromProfile({ keykeeperMspName: " " }).keykeeperMspName).toBeNull();
    expect(fromProfile({ keykeeperMspName: 3 }).keykeeperMspName).toBeNull();
  });
});

// Keykeeper: the organization's plan, for the Plan page and the plan banners (DESIGN.md, "Plans and billing").
describe("an organization's plan", () => {
  function fromProfile(answer: Record<string, unknown>) {
    const data = new OrganizationData(new ProfileOrganizationResponse({ id: "org", ...answer }), {
      isMember: true,
      isProviderUser: false,
    });
    // The way it comes back out of the stored state.
    return new Organization(OrganizationData.fromJSON(JSON.parse(JSON.stringify(data))));
  }

  it("is kept as the server tells it", () => {
    const plan = {
      enforced: true,
      plan: "business",
      state: "ended",
      freeUntil: null,
      freeWhy: null,
      until: null,
      renews: null,
      endsAt: null,
      storageGb: 0,
      people: null,
      coveredBy: { id: "msp-1", name: "Contoso IT" },
      canManage: false,
      canPay: false,
      ownersOnlyFrom: "2026-12-31T12:00:00.000000Z",
      sharedItemsOpen: false,
    };
    expect(fromProfile({ keykeeperPlan: plan }).keykeeperPlan).toEqual(plan);
  });

  it("is not enforced on a server that doesn't say, or says so", () => {
    expect(fromProfile({}).keykeeperPlan).toEqual({ enforced: false });
    expect(fromProfile({ keykeeperPlan: { enforced: false } }).keykeeperPlan).toEqual({
      enforced: false,
    });
  });
});
