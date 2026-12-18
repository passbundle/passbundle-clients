// Keykeeper: what a page's new-password fields say about the password they
// take (DESIGN.md, "Saving", "Generated passwords are saved at once"): their
// `passwordrules` (Apple's password rules language), `minlength`, and
// `maxlength`. Assisted password change reads these from its form; every
// generated password the extension fills into a page, from the menu inside a
// field, the right-click menu, or the shortcut, is made to them too
// (`forPageRules`), so a sign-up with rules stricter than the generator's
// usual 20 characters gets a password it accepts.

import { FieldPasswordRules } from "@bitwarden/common/tools/keykeeper/password-rules";

import AutofillField from "../models/autofill-field";

/** The field's `passwordrules` and `minlength`, when it has them, for its page details. */
export function passwordRuleAttributes(
  element: Element,
): Pick<AutofillField, "passwordRules" | "minLength"> {
  const found: Pick<AutofillField, "passwordRules" | "minLength"> = {};
  const rules = element.getAttribute("passwordrules");
  if (rules != null && rules.trim() !== "") {
    found.passwordRules = rules;
  }
  const minLength = Number.parseInt(element.getAttribute("minlength") ?? "", 10);
  if (Number.isInteger(minLength) && minLength > 0) {
    found.minLength = minLength;
  }
  return found;
}

/** Upstream reads a field without a maxlength as 999: no limit of the page's. */
const NO_MAX_LENGTH = 999;

/**
 * The rules a page's new-password fields set, for the fields of one form
 * when it's given (its opid; "" or null for fields outside any form), or all.
 */
export function newPasswordFieldRules(
  fields: AutofillField[] | null | undefined,
  isNewPasswordField: (field: AutofillField) => boolean,
  form?: string | null,
): FieldPasswordRules[] {
  const inForm = (field: AutofillField) =>
    form === undefined || (field.form ?? "") === (form ?? "");
  return (fields ?? [])
    .filter((field) => inForm(field) && isNewPasswordField(field))
    .map((field) => ({
      passwordRules: field.passwordRules ?? null,
      minLength: field.minLength ?? null,
      maxLength: field.maxLength === NO_MAX_LENGTH ? null : (field.maxLength ?? null),
    }));
}
