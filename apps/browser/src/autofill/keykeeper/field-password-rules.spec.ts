import AutofillField from "../models/autofill-field";

import { newPasswordFieldRules, passwordRuleAttributes } from "./field-password-rules";

describe("passwordRuleAttributes", () => {
  it("reads a field's passwordrules and minlength", () => {
    const input = document.createElement("input");
    input.setAttribute("passwordrules", "required: upper; maxlength: 16;");
    input.setAttribute("minlength", "12");

    expect(passwordRuleAttributes(input)).toEqual({
      passwordRules: "required: upper; maxlength: 16;",
      minLength: 12,
    });
  });

  it("reads nothing from a field without them, or with an empty or silly one", () => {
    const input = document.createElement("input");
    expect(passwordRuleAttributes(input)).toEqual({});
    input.setAttribute("passwordrules", " ");
    input.setAttribute("minlength", "-1");
    expect(passwordRuleAttributes(input)).toEqual({});
  });
});

describe("newPasswordFieldRules", () => {
  const field = (custom: Partial<AutofillField>) =>
    ({ opid: "f", elementNumber: 0, form: "join", maxLength: 999, ...custom }) as AutofillField;
  const isNew = (f: AutofillField) => f.autoCompleteType === "new-password";

  it("gives the new-password fields' rules, in one form or all", () => {
    const fields = [
      field({ autoCompleteType: "new-password", maxLength: 16, minLength: 12 }),
      field({ autoCompleteType: "current-password", maxLength: 8 }),
      field({ autoCompleteType: "new-password", form: "other", passwordRules: "required: digit;" }),
    ];

    expect(newPasswordFieldRules(fields, isNew, "join")).toEqual([
      { passwordRules: null, minLength: 12, maxLength: 16 },
    ]);
    expect(newPasswordFieldRules(fields, isNew)).toHaveLength(2);
  });

  it("reads upstream's 999 as no maxlength", () => {
    expect(newPasswordFieldRules([field({ autoCompleteType: "new-password" })], isNew)).toEqual([
      { passwordRules: null, minLength: null, maxLength: null },
    ]);
  });
});
