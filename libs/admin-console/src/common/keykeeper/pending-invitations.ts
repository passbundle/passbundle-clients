// Keykeeper: an invitation follows the email (DESIGN.md, "An invitation
// follows the email (D61)", in the meta repo), the same in the web vault and
// the extension. Someone who ignored their invitation and made their own
// account with that email sees "<organization> invited you" with Join on the
// vault page, every time it opens, until they
// join or an admin takes the invitation back. Not now hides it from the page
// only. Joining is their one click: upstream's acceptance, with account
// recovery enrollment where the organization has it, as the emailed link's.
// The server takes it only for a verified email.

/** An invitation waiting for this account's email (`GET /keykeeper/invitations/mine`). */
export type PendingInvitation = {
  memberId: string;
  organizationId: string;
  organizationName: string;
  publicKey: string | null;
  accountRecovery: boolean;
  memberHealth: boolean;
};

export type PendingInvitations = { invitations: PendingInvitation[]; verified: boolean };

/** What the banner needs from the app, so it can be tested without one. */
export interface PendingInvitationsPlatform {
  send(method: "GET" | "POST", path: string, body: unknown): Promise<unknown>;
  /** The user key encrypted to a public key, as upstream's enrollment does. */
  recoveryKey(publicKey: string): Promise<string>;
  sync(): Promise<void>;
}

/** The banner's line for an invitation. */
export function invitationLine(invitation: PendingInvitation, verified: boolean): string {
  const org = invitation.organizationName;
  const joining = verified
    ? `${org} invited you.`
    : `${org} invited you. Verify your email address to join: Settings, then My account, sends the email.`;
  const recovery = invitation.accountRecovery
    ? ` Joining lets ${org}'s admins reset your master password and then sign in as you.`
    : "";
  return `${joining}${recovery}`;
}

export class KeykeeperPendingInvitations {
  constructor(private readonly platform: PendingInvitationsPlatform) {}

  /** The invitations waiting for this account, or none when the server can't say. */
  async load(): Promise<PendingInvitations> {
    try {
      const answer = (await this.platform.send("GET", "/keykeeper/invitations/mine", null)) as {
        data?: PendingInvitation[];
        verified?: boolean;
      } | null;
      return {
        invitations: answer?.data ?? [],
        verified: answer?.verified === true,
      };
    } catch {
      return { invitations: [], verified: false };
    }
  }

  /** Joins: the person's click, with account recovery enrollment where it's on. */
  async join(invitation: PendingInvitation): Promise<void> {
    let resetPasswordKey: string | undefined;
    if (invitation.accountRecovery) {
      if (!invitation.publicKey) {
        throw new Error(`${invitation.organizationName} has no key for account recovery yet.`);
      }
      resetPasswordKey = await this.platform.recoveryKey(invitation.publicKey);
    }
    await this.platform.send("POST", `/keykeeper/invitations/${invitation.memberId}/join`, {
      resetPasswordKey,
    });
    await this.platform.sync();
  }
}
