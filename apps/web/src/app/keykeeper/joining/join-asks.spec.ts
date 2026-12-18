// Keykeeper: who asked to join, on the Members page (DESIGN.md, "Only people
// on the list join (D61)", in the meta repo).
import { askLine, JoinAsksPlatform, KeykeeperJoinAsks } from "./join-asks";

const bob = { email: "bob@acme.example", askedAt: "2026-12-17T10:00:00.000000Z" };

function setUp(answer: unknown = { data: [bob] }) {
  const sent: [string, string][] = [];
  const invited: [string, string][] = [];
  const platform: JoinAsksPlatform = {
    send: jest.fn(async (method, path) => {
      sent.push([method, path]);
      if (answer instanceof Error) {
        throw answer;
      }
      return method === "GET" ? answer : null;
    }),
    invite: jest.fn(async (organizationId, email) => {
      invited.push([organizationId, email]);
    }),
  };
  return { asks: new KeykeeperJoinAsks(platform), sent, invited };
}

describe("who asked to join, on the Members page", () => {
  it("lists the organization's asks", async () => {
    const { asks, sent } = setUp();
    expect(await asks.load("org-1")).toEqual([bob]);
    expect(sent).toEqual([["GET", "/keykeeper/organizations/org-1/join-asks"]]);
  });

  it("shows nothing for someone the server doesn't show them to", async () => {
    const { asks } = setUp(new Error("Organization not found"));
    expect(await asks.load("org-1")).toEqual([]);
  });

  it("invites with one click, as the Members page's Invite does", async () => {
    const { asks, invited, sent } = setUp();
    await asks.invite("org-1", bob);
    expect(invited).toEqual([["org-1", "bob@acme.example"]]);
    // The server clears the ask itself when the address is invited.
    expect(sent).toEqual([]);
  });

  it("dismisses an ask by its address", async () => {
    const { asks, sent } = setUp();
    await asks.dismiss("org-1", bob);
    expect(sent).toEqual([
      ["DELETE", "/keykeeper/organizations/org-1/join-asks/bob%40acme.example"],
    ]);
  });

  it("says who asked", () => {
    expect(askLine(bob)).toBe("bob@acme.example asked to join.");
  });
});
