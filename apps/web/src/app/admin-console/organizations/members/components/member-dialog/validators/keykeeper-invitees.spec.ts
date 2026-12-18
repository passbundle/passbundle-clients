// Keykeeper: reading the Invite box, a name with each email (DESIGN.md,
// "Joining without typing or clicking (D60)", in the meta repo).
import { FormControl } from "@angular/forms";

import { inviteeNames, inviteeNamesValidator, parseInvitees } from "./keykeeper-invitees";
import { parseCommaSeparatedEmails } from "./parse-comma-separated-emails";

describe("parseInvitees", () => {
  it("reads a name and an email, one person per line", () => {
    expect(parseInvitees("Alice Kim, alice@acme.example\nbob@acme.example").people).toEqual([
      { email: "alice@acme.example", name: "Alice Kim" },
      { email: "bob@acme.example" },
    ]);
  });

  it("reads the forms people paste", () => {
    const people = parseInvitees(
      [
        "Alice Kim <alice@acme.example>",
        "Bob\tLee\tbob@acme.example",
        "Carol Diaz carol@acme.example",
        '"Dee Ong"; dee@acme.example',
        "Kim, Eve, eve@acme.example",
      ].join("\r\n"),
    ).people;
    expect(people).toEqual([
      { email: "alice@acme.example", name: "Alice Kim" },
      { email: "bob@acme.example", name: "Bob Lee" },
      { email: "carol@acme.example", name: "Carol Diaz" },
      { email: "dee@acme.example", name: "Dee Ong" },
      { email: "eve@acme.example", name: "Kim Eve" },
    ]);
  });

  it("reads several emails on one line, without names, as upstream's box did", () => {
    const parsed = parseInvitees("first@example.com, second@example.com,");
    expect(parsed.people).toEqual([
      { email: "first@example.com" },
      { email: "second@example.com" },
    ]);
    expect(parsed.problem).toBeNull();
  });

  it("refuses a line with a name and more than one email, naming the line", () => {
    expect(
      parseInvitees("ok@acme.example\nAlice Kim, alice@acme.example, bob@acme.example").problem,
    ).toBe(
      "Put each person with a name on a line of their own: Alice Kim, alice@acme.example, bob@acme.example",
    );
  });

  it("refuses a name over 50 characters", () => {
    const long = "A".repeat(51);
    expect(parseInvitees(`${long}, alice@acme.example`).problem).toBe(
      `A name is at most 50 characters: ${long}`,
    );
    expect(parseInvitees(`${"A".repeat(50)}, alice@acme.example`).problem).toBeNull();
  });

  it("keeps every entry of a line with several emails, so the email check names one that isn't", () => {
    expect(parseCommaSeparatedEmails("user@example.com, nonsense, user1@example.com")).toEqual([
      "user@example.com",
      "nonsense",
      "user1@example.com",
    ]);
  });

  it("keeps a line with no email as entries, so the email check names it", () => {
    expect(parseCommaSeparatedEmails("alice.acme.example")).toEqual(["alice.acme.example"]);
    expect(parseInvitees("Alice Kim").people).toEqual([]);
  });

  it("gives upstream's checks the emails alone", () => {
    expect(parseCommaSeparatedEmails("Alice Kim, alice@acme.example\nbob@acme.example")).toEqual([
      "alice@acme.example",
      "bob@acme.example",
    ]);
  });
});

describe("inviteeNames", () => {
  it("keys each name by its email, the first name given for an address", () => {
    expect(
      inviteeNames([
        { email: "alice@acme.example", name: "Alice Kim" },
        { email: "bob@acme.example" },
        { email: "Alice@acme.example", name: "Someone Else" },
      ]),
    ).toEqual({ "alice@acme.example": "Alice Kim" });
  });
});

describe("inviteeNamesValidator", () => {
  it("passes names it can read, and says what's wrong with one it can't", () => {
    expect(inviteeNamesValidator(new FormControl("Alice Kim, alice@acme.example"))).toBeNull();
    expect(inviteeNamesValidator(new FormControl(""))).toBeNull();
    expect(inviteeNamesValidator(new FormControl("A B, a@x.example, b@x.example"))).toEqual({
      keykeeperInviteNames: {
        message: "Put each person with a name on a line of their own: A B, a@x.example, b@x.example",
      },
    });
  });
});
