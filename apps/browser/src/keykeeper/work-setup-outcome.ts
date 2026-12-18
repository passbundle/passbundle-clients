// Keykeeper: what the extension says at each step of setting up a work
// account on a computer the install command set up (DESIGN.md, "Joining
// without typing or clicking (D60)", in the meta repo). Words only: who gets
// in is decided by the join's own checks afterwards.
import type { InstallCommandSignUp } from "@bitwarden/auth/angular";

import type { WorkSetupAnswer, WorkSetupStart } from "./work-setup";

/** The extension's first screen, signed out, on a computer with the command. */
export function firstScreenLines(start: WorkSetupStart): {
  invitation: string;
  setUp: string;
  /** Where "No invitation?" goes: the code's set-up page, or upstream's sign-up. */
  route: "/keykeeper-setup" | "/signup";
} {
  return {
    invitation: `Open the invitation ${start.organizationName} emailed you.`,
    setUp: start.codes
      ? "No invitation? Set up with your work email"
      : `No invitation? Create your account, then join ${start.organizationName}`,
    route: start.codes ? "/keykeeper-setup" : "/signup",
  };
}

export type WorkSetupOutcome =
  | { kind: "sign-up"; signUp: string; handoff: InstallCommandSignUp }
  | { kind: "told"; message: string; signIn: boolean };

/** What the server's answer to the code means for the person. */
export function outcomeOf(email: string, answer: WorkSetupAnswer): WorkSetupOutcome {
  const org = answer.organizationName;
  // Only people on the organization's list join (D61): anyone else is told
  // to ask IT, whatever else is true of the address.
  if (!answer.listed) {
    return { kind: "told", message: "Ask your IT team to invite you.", signIn: false };
  }
  if (answer.account) {
    return {
      kind: "told",
      message: `You already have a PassBundle account with ${email}. Sign in, and you'll be asked once whether to join ${org}.`,
      signIn: true,
    };
  }
  if (answer.emailedInvitation) {
    return {
      kind: "told",
      message: `${org}'s invitation to ${email} is for a role you set up from its email. Open the invitation ${org} sent you.`,
      signIn: false,
    };
  }
  if (answer.signUp == null) {
    return {
      kind: "told",
      message:
        answer.newAccounts === "closed"
          ? `This server isn't taking new accounts. Ask ${org}'s IT team to invite you.`
          : `This server can't make an account for ${email} here. Ask ${org}'s IT team to invite you.`,
      signIn: false,
    };
  }
  return {
    kind: "sign-up",
    signUp: answer.signUp,
    handoff: {
      email,
      organizationName: org,
      invited: answer.invited,
      name: answer.name,
      accountRecovery: answer.accountRecovery,
      memberHealth: answer.memberHealth,
      workAccount: answer.workAccount,
      mspName: answer.mspName,
      phrase: answer.phrase,
    },
  };
}
