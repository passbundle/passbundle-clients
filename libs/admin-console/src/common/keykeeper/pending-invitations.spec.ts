// Keykeeper: an invitation follows the email (DESIGN.md, "An invitation
// follows the email (D61)", in the meta repo).
import {
  KeykeeperPendingInvitations,
  PendingInvitation,
  PendingInvitationsPlatform,
  invitationLine,
} from "./pending-invitations";

const acme: PendingInvitation = {
  memberId: "member-1",
  organizationId: "org-1",
  organizationName: "Acme",
  publicKey: "AQID",
  accountRecovery: true,
  memberHealth: false,
};

function setUp(answer: unknown = { data: [acme], verified: true }) {
  const sent: [string, string, unknown][] = [];
  const platform: PendingInvitationsPlatform = {
    send: jest.fn(async (method, path, body) => {
      sent.push([method, path, body]);
      if (answer instanceof Error) {
        throw answer;
      }
      return method === "GET" ? answer : null;
    }),
    recoveryKey: jest.fn(async () => "4.recovery"),
    sync: jest.fn(async () => {}),
  };
  return { pending: new KeykeeperPendingInvitations(platform), platform, sent };
}

describe("an invitation that follows the email", () => {
  it("lists the invitations waiting for this account's email", async () => {
    const { pending } = setUp();
    expect(await pending.load()).toEqual({ invitations: [acme], verified: true });
  });

  it("shows nothing when the server can't say", async () => {
    const { pending } = setUp(new Error("offline"));
    expect(await pending.load()).toEqual({ invitations: [], verified: false });
  });

  it("joins with the person's click, enrolling in account recovery where it's on", async () => {
    const { pending, platform, sent } = setUp();
    await pending.join(acme);
    expect(platform.recoveryKey).toHaveBeenCalledWith("AQID");
    expect(sent).toEqual([
      ["POST", "/keykeeper/invitations/member-1/join", { resetPasswordKey: "4.recovery" }],
    ]);
    expect(platform.sync).toHaveBeenCalled();
  });

  it("sends no user key to an organization without account recovery", async () => {
    const { pending, platform, sent } = setUp();
    await pending.join({ ...acme, accountRecovery: false });
    expect(platform.recoveryKey).not.toHaveBeenCalled();
    expect(sent).toEqual([
      ["POST", "/keykeeper/invitations/member-1/join", { resetPasswordKey: undefined }],
    ]);
  });

  it("says what joining means, and to verify the email first where it isn't", () => {
    expect(invitationLine(acme, true)).toBe(
      "Acme invited you. Joining lets Acme's admins reset your master password and then sign in as you.",
    );
    expect(invitationLine({ ...acme, accountRecovery: false }, false)).toBe(
      "Acme invited you. Verify your email address to join: Settings, then My account, sends the email.",
    );
  });
});
