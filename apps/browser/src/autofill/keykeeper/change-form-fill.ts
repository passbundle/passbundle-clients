// Keykeeper: picking a saved login on a change-password form (DESIGN.md,
// "Saving", "Generated passwords are saved at once"). Upstream fills a login
// into every password field of the form it picks when the menu is opened in
// a sign-up's username field, and a change-password form with an email
// field beside the current and new passwords looks like one, so picking the
// login put the old password into the new-password boxes too. On a form with
// a current password and a new one, a saved login now fills the current
// password only, and the email or username only when it's empty; the new
// and confirm boxes get a generated password only when the person asks for
// one.

import AutofillField from "../models/autofill-field";
import { AutoFillConstants } from "../services/autofill-constants";
import { fieldContainsKeyword } from "../utils/qualification";

const hints = (field: AutofillField) =>
  (typeof field.autoCompleteType === "string" ? field.autoCompleteType : "")
    .toLowerCase()
    .split(/\s+/);

/** A field for a new password: marked new-password, or called one ("New password", "Confirm"). */
export function isNewPasswordFieldOfForm(field: AutofillField): boolean {
  if (hints(field).includes("current-password")) {
    return false;
  }
  return (
    hints(field).includes("new-password") ||
    fieldContainsKeyword(field, AutoFillConstants.AccountCreationFieldKeywords)
  );
}

/** A field for the current password: marked current-password, or called one. */
function isCurrentPasswordFieldOfForm(field: AutofillField): boolean {
  if (hints(field).includes("new-password")) {
    return false;
  }
  return (
    hints(field).includes("current-password") ||
    fieldContainsKeyword(field, AutoFillConstants.UpdatePasswordFieldKeywords)
  );
}

/** Which form a field is in ("" for none). */
const formOf = (field: AutofillField) => field.form ?? "";

/**
 * The change-password forms among a page's password fields: the forms (by
 * opid, "" for fields in none) with a current password field and a new one,
 * whether the page marks them with autocomplete hints or only calls them so.
 */
export function changePasswordForms(passwordFields: AutofillField[]): Set<string> {
  const current = new Set(passwordFields.filter(isCurrentPasswordFieldOfForm).map(formOf));
  const withNew = passwordFields.filter(isNewPasswordFieldOfForm).map(formOf);
  return new Set(withNew.filter((form) => current.has(form)));
}

/**
 * Whether a saved login leaves a field alone on a change-password form: a
 * new password field, or a username or email field already filled in.
 */
export function leftAloneOnChangeForm(field: AutofillField, changeForms: Set<string>): boolean {
  if (!changeForms.has(formOf(field))) {
    return false;
  }
  if (isNewPasswordFieldOfForm(field)) {
    return true;
  }
  return field.type !== "password" && typeof field.value === "string" && field.value.trim() !== "";
}
