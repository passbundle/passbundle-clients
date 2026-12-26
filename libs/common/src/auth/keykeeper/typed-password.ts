// Keykeeper: the master password's server hash, as typed in this page and
// taken by the server, for 10 minutes. Setting up two-step login in a web
// vault a rule holds back (DESIGN.md, "Straight to set-up") doesn't ask for it
// again within those minutes; after them, or after a reload, which forgets it,
// it asks. Kept in memory only, never stored, and only by the web vault.

/** How long a typed master password counts as just typed. */
export const KEYKEEPER_TYPED_PASSWORD_MS = 10 * 60 * 1000;

let typed: { email: string; hash: string; at: number } | null = null;
let forgetting: ReturnType<typeof setTimeout> | undefined;

const account = (email: string) => email.trim().toLowerCase();

/** The server took this hash of the master password typed here for this account. */
export function keykeeperPasswordTyped(email: string, hash: string): void {
  typed = { email: account(email), hash, at: Date.now() };
  clearTimeout(forgetting);
  forgetting = setTimeout(keykeeperForgetTypedPassword, KEYKEEPER_TYPED_PASSWORD_MS);
}

/** The hash, while it was typed for this account less than 10 minutes ago. */
export function keykeeperRecentlyTypedPassword(email: string): string | null {
  const now = Date.now();
  if (typed != null && (now < typed.at || now - typed.at >= KEYKEEPER_TYPED_PASSWORD_MS)) {
    // The timer may be late: a sleeping computer's, say.
    keykeeperForgetTypedPassword();
  }
  return typed?.email === account(email) ? typed.hash : null;
}

export function keykeeperForgetTypedPassword(): void {
  typed = null;
  clearTimeout(forgetting);
}
