import AutofillField from "../models/autofill-field";

import { takesUsername, usernameRank } from "./save-username";

/** A text field with nothing said about it but what a test gives. */
function field(described: Partial<AutofillField>): AutofillField {
  return { opid: "f", elementNumber: 0, viewable: true, type: "text", ...described } as AutofillField;
}

function input(value: string): HTMLInputElement {
  const element = document.createElement("input");
  element.value = value;
  return element;
}

describe("usernameRank", () => {
  it.each([
    ["marked as the username", { autoCompleteType: "username" }, 3],
    ["marked as the username in a section", { autoCompleteType: "section-signup username" }, 3],
    ["called a username", { "label-tag": "Choose a username" }, 2],
    ["called a user ID", { htmlID: "userid" }, 2],
    ["an email address", { type: "email", autoCompleteType: "email", "label-tag": "Email" }, 1],
    ["a phone number", { type: "tel", "label-tag": "Mobile number" }, 1],
    ["an email address typed again", { type: "email", "label-tag": "Confirm email" }, 0],
    ["one to repeat", { "label-tag": "Repeat your email address" }, 0],
    ["one to re-enter", { placeholder: "Re-enter email" }, 0],
    ["one to type again", { "label-aria": "Email again" }, 0],
  ])("is right for a field %s", (_, described, rank) => {
    expect(usernameRank(field(described))).toBe(rank);
  });
});

describe("takesUsername", () => {
  const username = input("lark-lantern");
  const email = input("lark@lantern-forum.test");

  it("takes the first field, and the same field again", () => {
    expect(takesUsername(null, email, field({ type: "email" }))).toBe(true);
    expect(takesUsername({ element: email, rank: 1 }, email, field({ type: "email" }))).toBe(true);
  });

  it("keeps a marked username from an email address or a confirmation typed after it", () => {
    const source = { element: username, rank: 3 };

    expect(takesUsername(source, email, field({ type: "email", "label-tag": "Email" }))).toBe(false);
    expect(takesUsername(source, email, field({ "label-tag": "Confirm email" }))).toBe(false);
  });

  it("lets a field as sure, or surer, take the place of one typed before, as upstream does", () => {
    const source = { element: email, rank: 1 };

    expect(takesUsername(source, username, field({ "label-tag": "Phone" }))).toBe(true);
    expect(takesUsername(source, username, field({ autoCompleteType: "username" }))).toBe(true);
  });

  it("lets any field take the place of one the person emptied", () => {
    expect(takesUsername({ element: input(""), rank: 3 }, email, field({ "label-tag": "Confirm" }))).toBe(
      true,
    );
  });
});
