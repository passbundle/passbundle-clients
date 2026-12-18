import { clientOwner, clientOwnerLine, clientOwnerProblem } from "./client-owner";

describe("a client's own owners in the MSP console", () => {
  it("names them, saying who hasn't joined yet", () => {
    expect(clientOwnerLine({ ownOwners: [{ email: "dana@acme.test", joined: true }] })).toEqual({
      text: "Its own owner: dana@acme.test",
      missing: false,
    });
    expect(
      clientOwnerLine({
        ownOwners: [
          { email: "dana@acme.test", joined: true },
          { email: "lee@acme.test", joined: false },
        ],
      }),
    ).toEqual({ text: "Its own owners: dana@acme.test, lee@acme.test (invited)", missing: false });
  });

  it("says a client has none, and why it matters", () => {
    expect(clientOwnerLine({ ownOwners: [] })).toEqual({
      text: "No owner of its own. Invite one as an owner on its Members page: if your plan ends, only a client's own owners can open its items.",
      missing: true,
    });
  });

  it("says nothing where the server doesn't", () => {
    expect(clientOwnerLine({})).toBeNull();
  });
});

describe("the owner typed when adding a client", () => {
  it("is needed where the server says so, and otherwise optional", () => {
    for (const typed of ["", "   ", null, undefined]) {
      expect(clientOwnerProblem(typed, true)).toBe(
        "Name one of the client's own people as its owner.",
      );
      expect(clientOwnerProblem(typed, false)).toBeNull();
    }
  });

  it("is an email address when given", () => {
    expect(clientOwnerProblem(" dana@acme.test ", true)).toBeNull();
    for (const typed of ["dana", "dana@", "@acme.test", "a@b@c"]) {
      expect(clientOwnerProblem(typed, false)).toBe("That isn't an email address.");
    }
  });

  // Keykeeper: a name with the email, which the invitation fills in
  // (DESIGN.md, "Joining without typing or clicking (D60)").
  it("takes a name with the email, and one person only", () => {
    expect(clientOwnerProblem("Dana Ruiz, dana@acme.test", true)).toBeNull();
    expect(clientOwnerProblem("Dana Ruiz <dana@acme.test>", true)).toBeNull();
    expect(clientOwner("Dana Ruiz, dana@acme.test")).toEqual({
      email: "dana@acme.test",
      name: "Dana Ruiz",
    });
    expect(clientOwner(" dana@acme.test ")).toEqual({ email: "dana@acme.test" });
    expect(clientOwner("")).toBeNull();
    expect(clientOwnerProblem("dana@acme.test, eli@acme.test", true)).toBe(
      "Name one person as the client's owner.",
    );
    expect(clientOwnerProblem("Dana Ruiz, dana@acme.test, eli@acme.test", true)).toBe(
      "Put each person with a name on a line of their own: Dana Ruiz, dana@acme.test, eli@acme.test",
    );
  });
});
