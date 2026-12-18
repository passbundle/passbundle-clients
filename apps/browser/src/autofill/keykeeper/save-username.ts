// Keykeeper: which field's value the save prompt offers as the username
// (DESIGN.md, "Saving"). Upstream keeps the last field typed into that could
// be a username, so on a sign-up that asks for a username and then an email
// address typed twice, the confirmation's value was saved as the username,
// and the next sign-in with the real username offered to save the login a
// second time. Here a field the page marks as the username
// (autocomplete="username") comes first, then one that calls itself a
// username, then any other (an email address, a phone number); a field that
// asks for something again ("Confirm email", "Repeat", "Re-enter") never
// takes the place of another. Between two fields that are as sure, the last
// one typed into wins, as upstream has it.

import AutofillField from "../models/autofill-field";
import { fieldContainsKeyword } from "../utils/qualification";

/** Words that call a field a username, in the languages upstream knows. */
const USERNAME_WORDS = [
  "username",
  "user name",
  "userid",
  "user id",
  "login id",
  "benutzername",
  "benutzer name",
  "benutzerid",
  "benutzer id",
];

/** Words that ask for something typed a second time. */
const REPEAT_WORDS = [
  "confirm",
  "repeat",
  "retype",
  "re-enter",
  "again",
  "bestätigen",
  "wiederholen",
];

/** How sure a field is to hold the username: 3 marked, 2 named, 1 any other, 0 a repeat. */
export function usernameRank(field: AutofillField): number {
  if (fieldContainsKeyword(field, REPEAT_WORDS)) {
    return 0;
  }
  const hint = typeof field.autoCompleteType === "string" ? field.autoCompleteType : "";
  if (hint.toLowerCase().split(/\s+/).includes("username")) {
    return 3;
  }
  return fieldContainsKeyword(field, USERNAME_WORDS) ? 2 : 1;
}

/** The field the username to save comes from now, and how sure it is. */
export type UsernameSource = { element: Element; rank: number };

/**
 * Whether a field just typed into becomes the username to save: when there's
 * none yet, it's the same field, the one there was has been emptied, or it's
 * at least as sure as that one.
 */
export function takesUsername(
  current: UsernameSource | null,
  element: Element,
  field: AutofillField,
): boolean {
  if (current == null || current.element === element) {
    return true;
  }
  if (!(current.element as HTMLInputElement).value) {
    return true;
  }
  return usernameRank(field) >= current.rank;
}
