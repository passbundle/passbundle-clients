// Keykeeper: the sign-up page when the company asked (DESIGN.md, "Joining
// without typing or clicking (D60)", in the meta repo).
import {
  fromInstallCommand,
  fromInvitation,
  InstallCommandSignUp,
  keptName,
  keykeeperSignUpHandoff,
  nameToSend,
} from "./keykeeper-invited-sign-up";

const given: InstallCommandSignUp = {
  email: "alice@acme.example",
  organizationName: "Acme",
  invited: true,
  name: "Alice Kim",
  accountRecovery: true,
  memberHealth: true,
  workAccount: false,
  mspName: null,
  phrase: ["alpha", "bravo", "charlie"],
};

describe("the sign-up page the company asked for", () => {
  it("fixes an invitation's email and fills in the name the server gives for its token", () => {
    expect(
      fromInvitation("alice@acme.example", { email: "Alice@acme.example", name: "Alice Kim" }),
    ).toEqual({
      email: "alice@acme.example",
      name: "Alice Kim",
      title: null,
      subtitle: null,
      lines: [],
      phrase: null,
    });
    expect(
      fromInvitation("bob@acme.example", { email: "bob@acme.example", name: null })?.name,
    ).toBe("");
  });

  it("is upstream's page when the server can't say, or speaks of another address", () => {
    expect(fromInvitation("alice@acme.example", null)).toBeNull();
    expect(
      fromInvitation("alice@acme.example", { email: "eve@acme.example", name: "Eve" }),
    ).toBeNull();
  });

  it("says who invited whom after the install command's code, and what joining means, as information", () => {
    expect(fromInstallCommand(given)).toEqual({
      email: "alice@acme.example",
      name: "Alice Kim",
      title: "Acme invited alice@acme.example",
      subtitle: "Set your master password to start.",
      lines: [
        "Acme's admins will be able to reset your master password and then sign in as you.",
        "Admins at Acme will see how many of your own passwords are weak, reused, or exposed. Never which ones.",
      ],
      phrase: "alpha bravo charlie",
    });
  });

  it("asks to join as the address when nothing invited it, and says what's the company's", () => {
    const page = fromInstallCommand({
      ...given,
      invited: false,
      name: null,
      accountRecovery: false,
      memberHealth: false,
      workAccount: true,
      mspName: "Bright IT",
      phrase: null,
    });
    expect(page.title).toBe("Join Acme as alice@acme.example");
    expect(page.name).toBe("");
    expect(page.lines).toEqual([
      "Admins at Acme and staff at Bright IT can see everything in this work account, your own folder included. Keep personal passwords in a personal account, which neither can ever see.",
    ]);
  });

  it("hands over in memory once, and only for the address the page is for", () => {
    keykeeperSignUpHandoff.give(given);
    expect(keykeeperSignUpHandoff.take("bob@acme.example")).toBeNull();
    // Taken, even by the wrong page: nothing lingers.
    expect(keykeeperSignUpHandoff.take("alice@acme.example")).toBeNull();
    keykeeperSignUpHandoff.give(given);
    expect(keykeeperSignUpHandoff.take(" ALICE@acme.example ")).toEqual(given);
    expect(keykeeperSignUpHandoff.take("alice@acme.example")).toBeNull();
  });

  it("keeps a name to one line of at most 50 characters, and sends none for a blank one", () => {
    expect(keptName(" Alice\n Kim ")).toBe("Alice Kim");
    expect([...keptName("é".repeat(60))].length).toBe(50);
    expect(nameToSend("  ")).toBeUndefined();
    expect(nameToSend(" Alice Kim ")).toBe("Alice Kim");
  });
});
