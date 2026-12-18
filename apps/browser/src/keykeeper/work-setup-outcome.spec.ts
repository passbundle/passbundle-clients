// Keykeeper: the words of setting up a work account with the install command
// (DESIGN.md, "Joining without typing or clicking (D60)", in the meta repo).
import { WorkSetupAnswer } from "./work-setup";
import { firstScreenLines, outcomeOf } from "./work-setup-outcome";

const answer: WorkSetupAnswer = {
  organizationId: "org-1",
  organizationName: "Acme",
  publicKey: "AQID",
  accountRecovery: true,
  memberHealth: false,
  workAccount: false,
  mspName: null,
  account: false,
  invited: false,
  emailedInvitation: false,
  name: null,
  newAccounts: null,
  listed: true,
  signUp: "a.b.c",
  phrase: ["alpha", "bravo"],
};

describe("setting up a work account with the install command", () => {
  it("first says to open the invitation, then offers setting up without one", () => {
    expect(
      firstScreenLines({ organizationName: "Acme", domains: ["acme.example"], codes: true }),
    ).toEqual({
      invitation: "Open the invitation Acme emailed you.",
      setUp: "No invitation? Set up with your work email",
      route: "/keykeeper-setup",
    });
    // Without domains or email, no code: upstream's sign-up, and the join window after.
    expect(firstScreenLines({ organizationName: "Acme", domains: [], codes: false })).toEqual({
      invitation: "Open the invitation Acme emailed you.",
      setUp: "No invitation? Create your account, then join Acme",
      route: "/signup",
    });
  });

  it("goes on to the master password for an address with no account, handing over the rest", () => {
    expect(outcomeOf("alice@acme.example", answer)).toEqual({
      kind: "sign-up",
      signUp: "a.b.c",
      handoff: {
        email: "alice@acme.example",
        organizationName: "Acme",
        invited: false,
        name: null,
        accountRecovery: true,
        memberHealth: false,
        workAccount: false,
        mspName: null,
        phrase: ["alpha", "bravo"],
      },
    });
    const invited = outcomeOf("alice@acme.example", {
      ...answer,
      invited: true,
      name: "Alice Kim",
    });
    expect(invited.kind === "sign-up" && invited.handoff.name).toBe("Alice Kim");
  });

  it("tells someone not on the organization's list to ask IT, and offers no account", () => {
    const notListed: WorkSetupAnswer[] = [
      { ...answer, listed: false, signUp: null },
      { ...answer, listed: false, account: true, signUp: null },
    ];
    for (const answerFor of notListed) {
      expect(outcomeOf("bob@acme.example", answerFor)).toEqual({
        kind: "told",
        message: "Ask your IT team to invite you.",
        signIn: false,
      });
    }
  });

  it("sends someone with an account to sign in, where the join window asks once", () => {
    expect(outcomeOf("alice@acme.example", { ...answer, account: true, signUp: null })).toEqual({
      kind: "told",
      message:
        "You already have a PassBundle account with alice@acme.example. Sign in, and you'll be asked once whether to join Acme.",
      signIn: true,
    });
  });

  it("sends an admin's invitation to its email, and says when the server takes no new accounts", () => {
    expect(
      outcomeOf("alice@acme.example", {
        ...answer,
        invited: true,
        emailedInvitation: true,
        signUp: null,
      }),
    ).toEqual({
      kind: "told",
      message:
        "Acme's invitation to alice@acme.example is for a role you set up from its email. Open the invitation Acme sent you.",
      signIn: false,
    });
    expect(
      outcomeOf("alice@acme.example", { ...answer, newAccounts: "closed", signUp: null }),
    ).toEqual({
      kind: "told",
      message: "This server isn't taking new accounts. Ask Acme's IT team to invite you.",
      signIn: false,
    });
  });
});
