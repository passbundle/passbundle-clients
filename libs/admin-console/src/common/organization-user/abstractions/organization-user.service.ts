import { Observable } from "rxjs";

import { Organization } from "@bitwarden/common/admin-console/models/domain/organization";
import { ListResponse } from "@bitwarden/common/models/response/list.response";
import type { KeykeeperConfirmTarget } from "@bitwarden/key-management";

import { OrganizationUserConfirmRequest, OrganizationUserBulkResponse } from "../..";
import { OrganizationUserUpdateRequest } from "../models/requests";

export abstract class OrganizationUserService {
  /**
   * Builds a confirmation request for an organization user.
   * @param organization - The organization the user belongs to
   * @param member - Keykeeper: the member's user id and quantum-safe public key,
   *   which the organization's key is wrapped to (DESIGN.md, "Quantum-safe encryption")
   * @returns An observable that emits the confirmation request
   */
  abstract buildConfirmRequest(
    organization: Organization,
    member: KeykeeperConfirmTarget,
  ): Observable<OrganizationUserConfirmRequest>;

  /**
   * Confirms a user in an organization.
   * @param organization - The organization the user belongs to
   * @param userId - The ID of the organization user (the membership) to confirm
   * @param member - Keykeeper: the member's user id and quantum-safe public key
   * @returns An observable that completes when the user is confirmed
   */
  abstract confirmUser(
    organization: Organization,
    userId: string,
    member: KeykeeperConfirmTarget,
  ): Observable<void>;

  /**
   * Confirms multiple users in an organization.
   * @param organization - The organization the users belong to
   * @param userIdsWithKeys - Array of user IDs with their encrypted keys
   * @returns An observable that emits the bulk confirmation response
   */
  abstract bulkConfirmUsers(
    organization: Organization,
    userIdsWithKeys: { id: string; key: string }[],
  ): Observable<ListResponse<OrganizationUserBulkResponse>>;

  abstract restoreUser(organization: Organization, userId: string): Observable<void>;

  /**
   * Keykeeper: the name of a member's own folder (upstream's "My Items"), encrypted with the
   * organization's key, as a confirm sends it, for a folder the confirm didn't make (DESIGN.md,
   * "Work and personal", "When no confirm made it").
   */
  abstract keykeeperOwnFolderName(organization: Organization): Observable<string>;

  abstract bulkRestoreUsers(
    organization: Organization,
    userIds: string[],
  ): Observable<ListResponse<OrganizationUserBulkResponse>>;

  /**
   * Updates a user's role and settings in an organization. When the target role is subject to the
   * Centralize Organization Ownership policy (i.e. User or Custom), an encrypted default collection
   * name is included so the server can create the "My Items" collection if it is missing.
   */
  abstract updateUser(
    organization: Organization,
    userId: string,
    request: OrganizationUserUpdateRequest,
  ): Observable<void>;
}
