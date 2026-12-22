// Keykeeper: who opens an organization's Rollout page in its admin console
// (DESIGN.md, "Rollout"): owners, admins, and custom roles with Access
// reports (upstream's `canAccessReports`), where the organization has the
// company features (a family has none). The server answers the same people
// and everyone else "not found", which is the page's real guard; this keeps it
// off the menu and its address for anyone it would turn away.
import { Organization } from "@bitwarden/common/admin-console/models/domain/organization";

import { hasCompanyFeatures } from "../plan/company-features";

export function canSeeRollout(organization: Organization): boolean {
  // Strictly true or false: the route guard refuses anything else.
  return organization.canAccessReports === true && hasCompanyFeatures(organization);
}
