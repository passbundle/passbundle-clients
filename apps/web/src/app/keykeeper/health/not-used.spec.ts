// Keykeeper: where an organization's login nobody has used lately is, in its
// report (DESIGN.md, "When a login was last used").
import { translate } from "@bitwarden/common/billing/keykeeper/plan-messages.spec-util";
import { CipherType } from "@bitwarden/common/vault/enums";

import { AccessMemberInput, reviewAccess } from "../access/access-review";

import { notUsedPlaces } from "./not-used";

const grant = (id: string) => ({ id, readOnly: false, hidePasswords: false, manage: false });

function member(
  id: string,
  name: string,
  extra: Partial<AccessMemberInput> = {},
): AccessMemberInput {
  return {
    id,
    name,
    email: `${id}@example.test`,
    role: "user",
    status: "confirmed",
    allItems: false,
    mspStaff: false,
    collections: [],
    groups: [],
    ...extra,
  };
}

const review = reviewAccess({
  members: [
    member("owner", "Olga Owner", { role: "owner" }),
    member("ana", "Ana Diaz", { collections: [grant("finance")] }),
    member("ben", "Ben Ito", { groups: ["accounting"] }),
    member("cy", "", { collections: [grant("finance"), grant("payroll")] }),
  ],
  groups: [{ id: "accounting", name: "Accounting", collections: [grant("finance")] }],
  folders: [
    { id: "finance", name: "Finance" },
    { id: "payroll", name: "Payroll" },
    { id: "front-desk", name: "Front desk" },
  ],
  items: [
    {
      id: "bank",
      name: "Bank",
      type: CipherType.Login,
      collectionIds: ["finance", "payroll"],
      deleted: false,
    },
  ],
  adminsSeeEverything: true,
});

describe("notUsedPlaces", () => {
  it("names its shared folders, then the groups and people they're assigned to", () => {
    expect(notUsedPlaces(["finance", "payroll"], review, translate, "en")).toEqual({
      folders: "Finance and Payroll",
      reach: "Accounting (group), Ana Diaz, and cy@example.test",
    });
  });

  it("names only owners and admins for a folder nobody is assigned to, or no folder", () => {
    expect(notUsedPlaces(["front-desk"], review, translate, "en")).toEqual({
      folders: "Front desk",
      reach: "Only owners and admins",
    });
    expect(notUsedPlaces([], review, translate, "en")).toEqual({
      folders: "Not in a shared folder",
      reach: "Only owners and admins",
    });
  });

  it("names at most six, then how many more", () => {
    const many = reviewAccess({
      members: Array.from({ length: 9 }, (_, i) =>
        member(`p${i}`, `Person ${i}`, { collections: [grant("finance")] }),
      ),
      groups: [],
      folders: [{ id: "finance", name: "Finance" }],
      items: [],
      adminsSeeEverything: true,
    });
    expect(notUsedPlaces(["finance"], many, translate, "en").reach).toBe(
      "Person 0, Person 1, Person 2, Person 3, Person 4, Person 5, and 3 more",
    );
  });
});
