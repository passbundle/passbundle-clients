// Keykeeper: Invite takes a name with each email, one person per line, so the
// invitation's link and sign-up page fill in who it's for and the person
// types only a master password. See DESIGN.md, "Joining without typing or
// clicking (D60)", in the meta repo.
import { AbstractControl, ValidationErrors } from "@angular/forms";

/** Upstream's limit for an account's name, which the server checks too. */
export const INVITE_NAME_MAX = 50;

/** One person to invite: their email, and the name the admin gave them, if any. */
export type Invitee = { email: string; name?: string };

/**
 * What the Invite box holds: each person, every entry that looks like an
 * email (for upstream's checks, which count and check them), and the first
 * line that can't be read, said in words.
 */
export type ParsedInvitees = { people: Invitee[]; emails: string[]; problem: string | null };

/** `Alice Kim <alice@acme.com>`, as mail programs write it. */
const NAMED_ADDRESS = /^(.*?)<\s*([^<>\s]+@[^<>\s]+)\s*>$/;

/** A name part as people paste it: without surrounding quotes. */
const unquoted = (part: string) =>
  part.replace(/^["'“”‘’]+|["'“”‘’]+$/g, "").trim();

/**
 * Reads the Invite box. Lines are people; on a line, commas, semicolons, and
 * tabs (a spreadsheet's cells) split entries, and an entry with an @ is the
 * email, whatever else is the name: "Alice Kim, alice@acme.com", "Alice Kim
 * <alice@acme.com>", "Alice<tab>Kim<tab>alice@acme.com", or "Alice Kim
 * alice@acme.com". A line with only emails, split by commas, is several
 * people without names, as upstream's box was, and each of its entries must
 * be an email. A line with no @ at all is kept as entries, so upstream's
 * email check says what's wrong with it.
 */
export function parseInvitees(value: string | null | undefined): ParsedInvitees {
  const people: Invitee[] = [];
  const emails: string[] = [];
  const problems: string[] = [];

  for (const line of (value ?? "").split(/\r?\n/)) {
    const entries = line
      .split(/[,;\t]/)
      .map((entry) => entry.trim())
      .filter((entry) => entry !== "");
    if (entries.length === 0) {
      continue;
    }
    const lineEmails: string[] = [];
    const nameParts: string[] = [];
    for (const entry of entries) {
      const named = NAMED_ADDRESS.exec(entry);
      if (named != null) {
        lineEmails.push(named[2].trim());
        if (unquoted(named[1]) !== "") {
          nameParts.push(unquoted(named[1]));
        }
        continue;
      }
      if (!entry.includes("@")) {
        nameParts.push(unquoted(entry));
        continue;
      }
      // An entry with an @ and spaces: the words with an @ are emails.
      for (const word of entry.split(/\s+/)) {
        if (word.includes("@")) {
          lineEmails.push(word.replace(/^[<("']+|[>)"',]+$/g, ""));
        } else if (unquoted(word) !== "") {
          nameParts.push(unquoted(word));
        }
      }
    }

    if (lineEmails.length === 0) {
      // No email on the line: upstream's check names it as one that isn't.
      emails.push(...entries);
      continue;
    }
    const name = nameParts.join(" ").replace(/\s+/g, " ").trim();
    if (lineEmails.length > 1) {
      // Several people on one line, as upstream's box had them: each entry
      // must be an email, so upstream's check names any that isn't.
      emails.push(...entries);
      if (name !== "") {
        problems.push(`Put each person with a name on a line of their own: ${line.trim()}`);
      }
      people.push(...lineEmails.map((email) => ({ email })));
      continue;
    }
    emails.push(lineEmails[0]);
    if (name !== "" && [...name].length > INVITE_NAME_MAX) {
      problems.push(`A name is at most ${INVITE_NAME_MAX} characters: ${name}`);
    }
    people.push(name === "" ? { email: lineEmails[0] } : { email: lineEmails[0], name });
  }
  return { people, emails, problem: problems[0] ?? null };
}

/**
 * Each email's name, for the invite request (`keykeeperNames`): the first
 * name given for an address, by its email as typed.
 */
export function inviteeNames(people: Invitee[]): Record<string, string> {
  const names: Record<string, string> = {};
  const seen = new Set<string>();
  for (const person of people) {
    const key = person.email.toLowerCase();
    if (person.name != null && !seen.has(key)) {
      names[person.email] = person.name;
      seen.add(key);
    }
  }
  return names;
}

/** The Invite box's names, checked: a line with a name and several emails, or a name too long. */
export function inviteeNamesValidator(control: AbstractControl): ValidationErrors | null {
  const { problem } = parseInvitees(control.value);
  return problem == null ? null : { keykeeperInviteNames: { message: problem } };
}
