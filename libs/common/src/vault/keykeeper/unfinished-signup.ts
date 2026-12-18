// Keykeeper: generated passwords are saved at once (DESIGN.md, "Saving",
// "Generated passwords are saved at once"). The moment a password the
// generator made goes into a sign-up form, the browser extension saves it
// as a new login for the page's site, before the form is sent, so a
// generated password never lives only in the generator's history. Until the
// site has taken the sign-up, the login carries a small note, "Sign-up not
// finished", which every device shows with Keep and Delete. This is the part
// the extension's background, its popup, and the web vault share: the note,
// the new login, and the names it gets.
//
// The note is stored like assisted password change's marker
// (password-change.ts): a text custom field named `keykeeper.signup`,
// encrypted with the item, holding `{"v": 1, "state": "pending" | "refused",
// "site": "<host>", "at": "<when it was saved>"}`. No password is in it, and
// like every `keykeeper.*` field it never shows as a custom field.

import { CipherType, FieldType } from "../enums";
import { CipherView } from "../models/view/cipher.view";
import { FieldView } from "../models/view/field.view";
import { LoginUriView } from "../models/view/login-uri.view";
import { LoginView } from "../models/view/login.view";

import { editableCopy } from "./password-change";

/** The note's field. A text field: upstream's save keeps a hidden field's old values in password history. */
export const UNFINISHED_SIGNUP_FIELD_NAME = "keykeeper.signup";

/** pending: saved before the form was sent, the result not known. refused: the site turned it down. */
export type UnfinishedSignupState = "pending" | "refused";

export type UnfinishedSignup = {
  v: 1;
  state: UnfinishedSignupState;
  /** The site's host, as the person sees it. */
  site: string;
  /** When the login was saved, as an ISO date. */
  at: string;
};

const STATES: ReadonlySet<string> = new Set(["pending", "refused"]);
const HOST = /^[a-z0-9.-]{1,253}(:\d{1,5})?$/;

type FieldLike = { name?: string | null; value?: string | null };

/** The item's note, if it has one that reads cleanly. */
export function unfinishedSignup(
  item: { fields?: FieldLike[] | null } | null | undefined,
): UnfinishedSignup | null {
  const value = (item?.fields ?? []).find((f) => f.name === UNFINISHED_SIGNUP_FIELD_NAME)?.value;
  if (typeof value !== "string" || value.length > 1000) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return null;
  }
  const note = parsed as Partial<UnfinishedSignup> | null;
  if (
    note == null ||
    note.v !== 1 ||
    typeof note.state !== "string" ||
    !STATES.has(note.state) ||
    typeof note.site !== "string" ||
    !HOST.test(note.site) ||
    typeof note.at !== "string" ||
    !Number.isFinite(new Date(note.at).getTime())
  ) {
    return null;
  }
  return { v: 1, state: note.state as UnfinishedSignupState, site: note.site, at: note.at };
}

/** The item's fields with the note set, replaced, or (null) taken off. */
export function fieldsWithSignupNote<T extends FieldLike>(
  fields: T[] | null | undefined,
  note: UnfinishedSignup | null,
): (T | FieldView)[] {
  const others: (T | FieldView)[] = (fields ?? []).filter(
    (f) => f.name !== UNFINISHED_SIGNUP_FIELD_NAME,
  );
  if (note == null) {
    return others;
  }
  const field = new FieldView();
  field.name = UNFINISHED_SIGNUP_FIELD_NAME;
  field.type = FieldType.Text;
  field.value = JSON.stringify(note);
  return [...others, field];
}

/** The address of a website's page, or null for anything else (a browser's own page, a file). */
export function websitePage(url: string | null | undefined): URL | null {
  try {
    const page = new URL(url ?? "");
    return page.protocol === "https:" || page.protocol === "http:" ? page : null;
  } catch {
    return null;
  }
}

/** The name a new login gets from its site: its host, without "www.", as the save prompt names it. */
export function loginNameForSite(url: string | null | undefined): string | null {
  const page = websitePage(url);
  return page == null ? null : page.hostname.replace(/^www\./, "");
}

/**
 * The login a generated password is saved as, the moment it goes into a
 * sign-up form: the page's address as its website, a name from the site,
 * the username typed or already there (or none yet), the password, and the
 * note. The caller saves it. Null for a page that isn't a website's.
 */
export function newGeneratedLogin(
  url: string,
  username: string,
  password: string,
  now: Date,
): CipherView | null {
  const page = websitePage(url);
  if (page == null) {
    return null;
  }
  const website = new LoginUriView();
  website.uri = url;
  const item = new CipherView();
  item.type = CipherType.Login;
  item.name = loginNameForSite(url)!;
  item.login = new LoginView();
  item.login.username = username || undefined;
  item.login.password = password;
  item.login.uris = [website];
  item.fields = fieldsWithSignupNote([], {
    v: 1,
    state: "pending",
    site: page.host.toLowerCase(),
    at: now.toISOString(),
  }) as FieldView[];
  return item;
}

/** The item with its note in a new state (the site turned the sign-up down). The caller saves it. */
export function withSignupState(item: CipherView, state: UnfinishedSignupState): CipherView | null {
  const note = unfinishedSignup(item);
  if (note == null) {
    return null;
  }
  const copy = editableCopy(item);
  copy.fields = fieldsWithSignupNote(copy.fields, { ...note, state }) as FieldView[];
  return copy;
}

/** "Keep", or the site took the sign-up: the item as it is, without the note. The caller saves it. */
export function withSignupFinished(item: CipherView): CipherView {
  const copy = editableCopy(item);
  copy.fields = fieldsWithSignupNote(copy.fields, null) as FieldView[];
  return copy;
}
