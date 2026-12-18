import { clientOwnerLine, clientOwnerProblem } from "./client-owner";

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
    for (const typed of ["dana", "dana@", "@acme.test", "a@b@c", "dana smith@acme.test"]) {
      expect(clientOwnerProblem(typed, false)).toBe("That isn't an email address.");
    }
  });
});
