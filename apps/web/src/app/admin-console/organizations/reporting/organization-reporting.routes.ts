import { Routes } from "@angular/router";

import { canAccessFeature } from "@bitwarden/angular/platform/guard/feature-flag.guard";
import { canAccessReportingTab } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { Organization } from "@bitwarden/common/admin-console/models/domain/organization";
import { FeatureFlag } from "@bitwarden/common/enums/feature-flag.enum";
import { EventsComponent } from "@bitwarden/web-vault/app/dirt/event-logs";

// eslint-disable-next-line no-restricted-imports
import { ExposedPasswordsReportComponent } from "../../../dirt/reports/pages/organizations/exposed-passwords-report.component";
// eslint-disable-next-line no-restricted-imports
import { InactiveTwoFactorReportComponent } from "../../../dirt/reports/pages/organizations/inactive-two-factor-report.component";
// eslint-disable-next-line no-restricted-imports
import { KeykeeperOrgExpiringItemsReportComponent } from "../../../dirt/reports/pages/organizations/keykeeper-expiring-items-report.component";
// eslint-disable-next-line no-restricted-imports
import { OrgPasskeyReportComponent } from "../../../dirt/reports/pages/organizations/org-passkey-report.component";
// eslint-disable-next-line no-restricted-imports
import { ReusedPasswordsReportComponent } from "../../../dirt/reports/pages/organizations/reused-passwords-report.component";
// eslint-disable-next-line no-restricted-imports
import { UnsecuredWebsitesReportComponent } from "../../../dirt/reports/pages/organizations/unsecured-websites-report.component";
// eslint-disable-next-line no-restricted-imports
import { WeakPasswordsReportComponent } from "../../../dirt/reports/pages/organizations/weak-passwords-report.component";
import { hasCompanyFeatures } from "../../../keykeeper/plan/company-features";
import { canSeeRollout } from "../../../keykeeper/rollout/rollout-access";
import { isPaidOrgGuard } from "../guards/is-paid-org.guard";
import { organizationPermissionsGuard } from "../guards/org-permissions.guard";
import { organizationRedirectGuard } from "../guards/org-redirect.guard";

import { ReportsHomeComponent } from "./reports-home.component";

export const organizationReportingRoutes: Routes = [
  {
    path: "",
    canActivate: [organizationPermissionsGuard(canAccessReportingTab)],
    children: [
      {
        path: "",
        pathMatch: "full",
        canActivate: [organizationRedirectGuard(getReportRoute)],
        children: [], // This is required to make the auto redirect work,
      },
      {
        path: "reports",
        component: ReportsHomeComponent,
        canActivate: [organizationPermissionsGuard()],
        data: {
          titleId: "reports",
        },
        children: [
          {
            path: "exposed-passwords-report",
            component: ExposedPasswordsReportComponent,
            data: {
              titleId: "exposedPasswordsReport",
            },
            canActivate: [isPaidOrgGuard()],
          },
          {
            path: "inactive-two-factor-report",
            component: InactiveTwoFactorReportComponent,
            data: {
              titleId: "inactive2faReport",
            },
            canActivate: [isPaidOrgGuard()],
          },
          {
            path: "reused-passwords-report",
            component: ReusedPasswordsReportComponent,
            data: {
              titleId: "reusedPasswordsReport",
            },
            canActivate: [isPaidOrgGuard()],
          },
          {
            path: "unsecured-websites-report",
            component: UnsecuredWebsitesReportComponent,
            data: {
              titleId: "unsecuredWebsitesReport",
            },
            canActivate: [isPaidOrgGuard()],
          },
          {
            path: "weak-passwords-report",
            component: WeakPasswordsReportComponent,
            data: {
              titleId: "weakPasswordsReport",
            },
            canActivate: [isPaidOrgGuard()],
          },
          // Keykeeper: the organization's items that expire (DESIGN.md, "Expiration dates").
          {
            path: "expiring-items-report",
            component: KeykeeperOrgExpiringItemsReportComponent,
            data: {
              titleId: "keykeeperExpiringItemsReport",
            },
          },
          // Keykeeper: members' own passwords, in numbers, for owners and admins.
          {
            path: "member-health-report",
            loadComponent: () =>
              import("../../../keykeeper/health/member-health-report.component").then(
                (m) => m.KeykeeperMemberHealthReportComponent,
              ),
            canActivate: [organizationPermissionsGuard((org) => org.isAdmin)],
            data: {
              titleId: "keykeeperMemberHealthReport",
            },
          },
          {
            path: "passkey-report",
            component: OrgPasskeyReportComponent,
            data: {
              titleId: "passkeyLoginReport",
            },
            canActivate: [
              isPaidOrgGuard(),
              canAccessFeature(FeatureFlag.PasskeyLoginReport, true, "../reports", false),
            ],
          },
        ],
      },
      // Keykeeper: only where the organization has an event log. Upstream
      // showed owners an upgrade page here, which read a billing API this
      // server never had.
      {
        path: "events",
        component: EventsComponent,
        canActivate: [organizationPermissionsGuard((org) => org.canAccessEventLogs)],
        data: {
          titleId: "eventLogs",
        },
      },
      // Keykeeper: who's using it, for owners, admins, and custom roles with
      // Access reports, where the organization has the company features
      // (DESIGN.md, "Rollout"). It loads no items. The server answers the
      // same people and turns everyone else away with "not found".
      {
        path: "rollout",
        loadComponent: () =>
          import("../../../keykeeper/rollout/org-rollout.component").then(
            (m) => m.KeykeeperOrgRolloutComponent,
          ),
        canActivate: [organizationPermissionsGuard(canSeeRollout)],
        data: {
          titleId: "keykeeperRollout",
        },
      },
      // Keykeeper: where the organization's events are sent (DESIGN.md,
      // "Sending events to security tools"). Owners and admins; the server
      // also turns away an MSP's technicians, and the page says so.
      {
        path: "event-streaming",
        loadComponent: () =>
          import("../../../keykeeper/event-streaming/org-event-streaming.component").then(
            (m) => m.KeykeeperOrgEventStreamingComponent,
          ),
        canActivate: [
          organizationPermissionsGuard((org) => org.isAdmin && hasCompanyFeatures(org)),
        ],
        data: {
          titleId: "keykeeperEventStreaming",
        },
      },
    ],
  },
];

function getReportRoute(organization: Organization): string | undefined {
  if (organization.canAccessEventLogs) {
    return "events";
  }
  if (organization.canAccessReports) {
    return "reports";
  }
  return undefined;
}
