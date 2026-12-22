// Keykeeper: who asked to join an organization without being on its list
// (DESIGN.md, "Only people on the list join (D61)", in the meta repo). The
// install command refuses anyone nobody invited and keeps the try as an ask;
// the Members page shows its owners and admins "bob@acme.com asked to join",
// with Invite (an ordinary invitation, sealed by their browser as any is)
// and Dismiss. Inviting the address clears the ask on the server.

/** One ask, as the server keeps it. */
export type JoinAsk = { email: string; askedAt: string };

/** What the asks need from the app, so they can be tested without one. */
export interface JoinAsksPlatform {
  send(method: "GET" | "DELETE", path: string): Promise<unknown>;
  /** Upstream's invite of one regular member, sealed as the Members page's Invite seals it. */
  invite(organizationId: string, email: string): Promise<void>;
}

/** The line for an ask. */
export function askLine(ask: JoinAsk): string {
  return `${ask.email} asked to join.`;
}

export class KeykeeperJoinAsks {
  constructor(private readonly platform: JoinAsksPlatform) {}

  /** The organization's asks, or none for someone the server doesn't show them to. */
  async load(organizationId: string): Promise<JoinAsk[]> {
    try {
      const answer = (await this.platform.send(
        "GET",
        `/keykeeper/organizations/${organizationId}/join-asks`,
      )) as { data?: JoinAsk[] } | null;
      return answer?.data ?? [];
    } catch {
      return [];
    }
  }

  /** Invites the address: it's on the list then, and the server forgets the ask. */
  async invite(organizationId: string, ask: JoinAsk): Promise<void> {
    await this.platform.invite(organizationId, ask.email);
  }

  async dismiss(organizationId: string, ask: JoinAsk): Promise<void> {
    await this.platform.send(
      "DELETE",
      `/keykeeper/organizations/${organizationId}/join-asks/${encodeURIComponent(ask.email)}`,
    );
  }
}
