// Keykeeper: the sign-up page when the company asked, so the person types only
// a master password. From an emailed invitation's link (upstream's, with
// nothing new in it), the page asks the server whom the invitation is for,
// with the link's own token, and shows the email fixed and the name filled
// in, editable. From the install command in the extension, once an emailed
// code proved the address, the set-up page hands the same over in memory,
// never in the page's address, with who invited whom and what joining means,
// as information, never as a question. See DESIGN.md, "Joining without typing
// or clicking (D60)", in the meta repo.

/** Upstream's limit for an account's name, which the server checks too. */
export const SIGN_UP_NAME_MAX = 50;

/** Who the page is for, and what it says above the master password. */
export type KeykeeperInvitedSignUp = {
  /** The address, shown in a field that can't be changed. */
  email: string;
  /** The name the invitation gave, or "": the person can change it. */
  name: string;
  /** The page's title and subtitle, when the page sets its own. */
  title: string | null;
  subtitle: string | null;
  /** What joining means, each a sentence, shown as information. */
  lines: string[];
  /** The organization's fingerprint phrase, to compare with IT's, or null. */
  phrase: string | null;
};

/** A name as the page may show it: trimmed, one line, at most 50 characters. */
export function keptName(name: string | null | undefined): string {
  // eslint-disable-next-line no-control-regex
  const kept = (name ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return [...kept].slice(0, SIGN_UP_NAME_MAX).join("");
}

/** What the server says about an invitation (`POST /keykeeper/invitations/who`). */
export type InvitationWho = { email?: string | null; name?: string | null };

/**
 * The page for an invitation's link, from the server's answer: its email
 * fixed, its name filled in. Upstream's title ("Join <organization>") stays.
 * Null when the answer isn't for the address the link names: the page is then
 * upstream's, and the server takes no other address anyway.
 */
export function fromInvitation(
  linkEmail: string,
  who: InvitationWho | null,
): KeykeeperInvitedSignUp | null {
  if (who?.email == null || who.email.trim().toLowerCase() !== linkEmail.trim().toLowerCase()) {
    return null;
  }
  return {
    email: linkEmail,
    name: keptName(who.name),
    title: null,
    subtitle: null,
    lines: [],
    phrase: null,
  };
}

/**
 * What the extension's install command set-up hands the sign-up page, once
 * the emailed code proved the address.
 */
export type InstallCommandSignUp = {
  email: string;
  organizationName: string;
  invited: boolean;
  name: string | null;
  accountRecovery: boolean;
  memberHealth: boolean;
  workAccount: boolean;
  mspName: string | null;
  phrase: string[] | null;
};

let handedOver: InstallCommandSignUp | null = null;

/**
 * The extension's set-up page hands the sign-up page what it learned, in
 * this page's memory: nothing of it goes in the address. A reload loses it,
 * and the page is then upstream's.
 */
export const keykeeperSignUpHandoff = {
  give(signUp: InstallCommandSignUp): void {
    handedOver = signUp;
  },
  /** What was handed over for this address, once. */
  take(email: string | null | undefined): InstallCommandSignUp | null {
    const given = handedOver;
    handedOver = null;
    if (given == null || email == null) {
      return null;
    }
    return given.email.trim().toLowerCase() === email.trim().toLowerCase() ? given : null;
  },
};

/** The page from what the install command's set-up handed over. */
export function fromInstallCommand(given: InstallCommandSignUp): KeykeeperInvitedSignUp {
  const org = keptName(given.organizationName) || "your organization";
  const msp = keptName(given.mspName);
  const lines: string[] = [];
  if (given.workAccount) {
    lines.push(
      msp !== ""
        ? `Admins at ${org} and staff at ${msp} can see everything in this work account, your own folder included. Keep personal passwords in a personal account, which neither can ever see.`
        : `Admins at ${org} can see everything in this work account, your own folder included. Keep personal passwords in a personal account, which ${org} can never see.`,
    );
  }
  if (given.accountRecovery) {
    lines.push(
      `${org}'s admins will be able to reset your master password and then sign in as you.`,
    );
  }
  if (given.memberHealth) {
    lines.push(
      `Admins at ${org} will see how many of your own passwords are weak, reused, or exposed. Never which ones.`,
    );
  }
  return {
    email: given.email,
    name: keptName(given.name),
    title: given.invited ? `${org} invited ${given.email}` : `Join ${org} as ${given.email}`,
    subtitle: "Set your master password to start.",
    lines,
    phrase: given.phrase != null && given.phrase.length > 0 ? given.phrase.join(" ") : null,
  };
}

/** The name to send with the sign-up: what the person left in the field, or none. */
export function nameToSend(typed: string | null | undefined): string | undefined {
  const name = keptName(typed);
  return name === "" ? undefined : name;
}
