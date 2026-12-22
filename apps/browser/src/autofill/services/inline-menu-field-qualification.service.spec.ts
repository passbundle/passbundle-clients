import { mock, MockProxy } from "jest-mock-extended";

import AutofillField from "../models/autofill-field";
import AutofillForm from "../models/autofill-form";
import AutofillPageDetails from "../models/autofill-page-details";
import { createAutofillFieldMock, createAutofillFormMock } from "../spec/autofill-mocks";

import { AutoFillConstants } from "./autofill-constants";
import { InlineMenuFieldQualificationService } from "./inline-menu-field-qualification.service";

describe("InlineMenuFieldQualificationService", () => {
  let pageDetails: MockProxy<AutofillPageDetails>;
  let inlineMenuFieldQualificationService: InlineMenuFieldQualificationService;

  beforeEach(() => {
    pageDetails = mock<AutofillPageDetails>({
      forms: {},
      fields: [],
    });
    inlineMenuFieldQualificationService = new InlineMenuFieldQualificationService();
  });

  describe("isFieldForLoginForm", () => {
    // Keykeeper: a text field just before a sign-in password field is its
    // username, whatever the site calls it.
    describe("a text field the menu has no word for, just before a password field", () => {
      const textField = (custom: Partial<AutofillField> = {}) =>
        mock<AutofillField>({
          type: "text",
          viewable: true,
          form: "f",
          elementNumber: 1,
          autoCompleteType: "",
          htmlID: "i_17",
          htmlName: "",
          placeholder: "",
          "label-aria": "Account name",
          ...custom,
        });
      const passwordField = (custom: Partial<AutofillField> = {}) =>
        mock<AutofillField>({
          type: "password",
          viewable: true,
          form: "f",
          elementNumber: 2,
          autoCompleteType: "",
          htmlID: "i_18",
          htmlName: "",
          placeholder: "",
          "label-aria": "Passcode",
          ...custom,
        });
      const page = (fields: AutofillField[]) =>
        mock<AutofillPageDetails>({
          forms: { f: mock<AutofillForm>({ opid: "f", htmlAction: "", htmlMethod: "post" }) },
          fields,
        });

      it("is the username of a sign-in form", () => {
        const user = textField();
        expect(
          inlineMenuFieldQualificationService.isFieldForLoginForm(
            user,
            page([user, passwordField()]),
          ),
        ).toBe(true);
      });

      it("isn't when the password is a new one, or one of two", () => {
        const user = textField();
        const fresh = passwordField({ autoCompleteType: "new-password" });
        expect(
          inlineMenuFieldQualificationService.isFieldForLoginForm(user, page([user, fresh])),
        ).toBe(false);
        const confirm = passwordField({ elementNumber: 3, htmlID: "i_19" });
        expect(
          inlineMenuFieldQualificationService.isFieldForLoginForm(
            user,
            page([user, passwordField(), confirm]),
          ),
        ).toBe(false);
      });

      it("isn't when its autocomplete hint says it's something else", () => {
        const name = textField({ autoCompleteType: "given-name" });
        expect(
          inlineMenuFieldQualificationService.isFieldForLoginForm(
            name,
            page([name, passwordField()]),
          ),
        ).toBe(false);
      });

      it("isn't when another field comes between it and the password", () => {
        const user = textField();
        const other = textField({ elementNumber: 2, htmlID: "i_20" });
        const password = passwordField({ elementNumber: 3 });
        expect(
          inlineMenuFieldQualificationService.isFieldForLoginForm(
            user,
            page([user, other, password]),
          ),
        ).toBe(false);
      });

      it("isn't when the password is in another form", () => {
        const user = textField({ form: "g" });
        expect(
          inlineMenuFieldQualificationService.isFieldForLoginForm(
            user,
            page([user, passwordField()]),
          ),
        ).toBe(false);
      });
    });

    it("does not disqualify totp fields for premium users", () => {
      inlineMenuFieldQualificationService["premiumEnabled"] = true;
      const field = mock<AutofillField>({
        type: "text",
        autoCompleteType: "one-time-code",
        htmlName: "totp",
        htmlID: "totp",
        placeholder: "totp",
      });

      expect(inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails)).toBe(
        true,
      );
    });

    it("disqualifies totp fields for non-premium users", () => {
      inlineMenuFieldQualificationService["premiumEnabled"] = false;
      const field = mock<AutofillField>({
        type: "text",
        autoCompleteType: "one-time-code",
        htmlName: "totp",
        htmlID: "totp",
        placeholder: "totp",
      });

      expect(inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails)).toBe(
        false,
      );
    });

    describe("qualifying a password field for a login form", () => {
      describe("an invalid password field", () => {
        it("has a `new-password` autoCompleteType", () => {
          const field = mock<AutofillField>({
            type: "password",
            autoCompleteType: "new-password",
            htmlName: "input-password",
            htmlID: "input-password",
            placeholder: "input-password",
          });

          expect(inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails)).toBe(
            false,
          );
        });

        it("has a keyword value that indicates the field is for a create account form", () => {
          const field = mock<AutofillField>({
            type: "password",
            placeholder: "create account password",
            autoCompleteType: "",
            htmlName: "input-password",
            htmlID: "input-password",
          });

          expect(inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails)).toBe(
            false,
          );
        });

        it("has a type that is an excluded type", () => {
          AutoFillConstants.ExcludedAutofillLoginTypes.forEach((excludedType) => {
            const field = mock<AutofillField>({
              type: excludedType,
              autoCompleteType: "",
            });

            expect(
              inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails),
            ).toBe(false);
          });
        });

        it("has an attribute present on the FieldIgnoreList, indicating that the field is a captcha", () => {
          AutoFillConstants.FieldIgnoreList.forEach((attribute, index) => {
            const field = mock<AutofillField>({
              type: "password",
              htmlID: index === 0 ? attribute : "",
              htmlName: index === 1 ? attribute : "",
              placeholder: index > 1 ? attribute : "",
              autoCompleteType: "",
            });

            expect(
              inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails),
            ).toBe(false);
          });
        });

        it("has a type other than `password` or `text`", () => {
          const field = mock<AutofillField>({
            type: "number",
            htmlID: "not-password",
            htmlName: "not-password",
            placeholder: "not-password",
            autoCompleteType: "",
          });

          expect(inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails)).toBe(
            false,
          );
        });

        it("has a type of `text` without an attribute that indicates the field is a password field", () => {
          const field = mock<AutofillField>({
            type: "text",
            htmlID: "something-else",
            htmlName: "something-else",
            placeholder: "something-else",
            autoCompleteType: "",
          });

          expect(inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails)).toBe(
            false,
          );
        });

        it("has a type of `text` and contains attributes that indicates the field is a search field", () => {
          const field = mock<AutofillField>({
            type: "text",
            htmlID: "search",
            htmlName: "something-else",
            placeholder: "something-else",
            autoCompleteType: "",
          });

          expect(inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails)).toBe(
            false,
          );
        });

        describe("does not have a parent form element", () => {
          beforeEach(() => {
            pageDetails.forms = {};
          });

          it("on a page that has more than one password field", () => {
            const field = mock<AutofillField>({
              type: "password",
              htmlID: "user-password",
              htmlName: "user-password",
              placeholder: "user-password",
              form: "",
              autoCompleteType: "",
            });
            const secondField = mock<AutofillField>({
              type: "password",
              htmlID: "some-other-password",
              htmlName: "some-other-password",
              placeholder: "some-other-password",
              autoCompleteType: "",
            });
            pageDetails.fields = [field, secondField];

            expect(
              inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails),
            ).toBe(false);
          });

          it("on a page that has more than one visible username field", () => {
            const field = mock<AutofillField>({
              type: "password",
              htmlID: "user-password",
              htmlName: "user-password",
              placeholder: "user-password",
              form: "",
              autoCompleteType: "",
            });
            const usernameField = mock<AutofillField>({
              type: "text",
              htmlID: "user-username",
              htmlName: "user-username",
              placeholder: "user-username",
              autoCompleteType: "",
            });
            const secondUsernameField = mock<AutofillField>({
              type: "text",
              htmlID: "some-other-user-username",
              htmlName: "some-other-user-username",
              placeholder: "some-other-user-username",
              autoCompleteType: "",
            });
            pageDetails.fields = [field, usernameField, secondUsernameField];

            expect(
              inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails),
            ).toBe(false);
          });

          it("has a disabled `autocompleteType` value", () => {
            const field = mock<AutofillField>({
              type: "password",
              htmlID: "user-password",
              htmlName: "user-password",
              placeholder: "user-password",
              form: "",
              autoCompleteType: "off",
            });

            expect(
              inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails),
            ).toBe(true);
          });
        });

        describe("has a parent form element", () => {
          let form: MockProxy<AutofillForm>;

          beforeEach(() => {
            form = mock<AutofillForm>({ opid: "validFormId" });
            pageDetails.forms = {
              validFormId: form,
            };
          });

          it("is structured with other password fields in the same form", () => {
            const field = mock<AutofillField>({
              type: "password",
              htmlID: "user-password",
              htmlName: "user-password",
              placeholder: "user-password",
              form: "validFormId",
              autoCompleteType: "",
            });
            const secondField = mock<AutofillField>({
              type: "password",
              htmlID: "some-other-password",
              htmlName: "some-other-password",
              placeholder: "some-other-password",
              form: "validFormId",
              autoCompleteType: "",
            });
            pageDetails.fields = [field, secondField];

            expect(
              inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails),
            ).toBe(false);
          });
        });
      });

      describe("a valid password field", () => {
        it("has an autoCompleteType of `current-password`", () => {
          const field = mock<AutofillField>({
            type: "password",
            autoCompleteType: "current-password",
            htmlID: "user-password",
            htmlName: "user-password",
            placeholder: "user-password",
          });

          expect(inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails)).toBe(
            true,
          );
        });

        it("is structured on a page with a single set of username and password fields", () => {
          const field = mock<AutofillField>({
            type: "password",
            htmlID: "user-password",
            htmlName: "user-password",
            placeholder: "user-password",
            autoCompleteType: "",
          });
          const usernameField = mock<AutofillField>({
            type: "text",
            htmlID: "user-username",
            htmlName: "user-username",
            placeholder: "user-username",
            autoCompleteType: "",
          });
          pageDetails.fields = [field, usernameField];

          expect(inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails)).toBe(
            true,
          );
        });

        it("has a type of `text` with an attribute that indicates the field is a password field", () => {
          const field = mock<AutofillField>({
            type: "text",
            htmlID: null,
            htmlName: "user-password",
            placeholder: "user-password",
            autoCompleteType: "",
          });

          expect(inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails)).toBe(
            true,
          );
        });

        it("has a type of `text` with an autoCompleteType of `current-password`", () => {
          const field = mock<AutofillField>({
            type: "text",
            htmlID: null,
            htmlName: "something-else",
            placeholder: "something-else",
            autoCompleteType: "current-password",
          });

          expect(inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails)).toBe(
            true,
          );
        });

        it("has a type of `text` with a space-separated autoCompleteType including `current-password`", () => {
          const field = mock<AutofillField>({
            type: "text",
            htmlID: null,
            htmlName: "something-else",
            placeholder: "something-else",
            autoCompleteType: "current-password webauthn",
          });

          expect(inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails)).toBe(
            true,
          );
        });

        it.each(["label-aria", "label-tag", "label-top"])(
          "has a type of `text` with the word `password` in %s",
          (attr) => {
            const field = mock<AutofillField>({
              type: "text",
              htmlID: null,
              htmlName: "something-else",
              placeholder: "something-else",
              autoCompleteType: "",
              [attr]: "Password",
            });

            expect(
              inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails),
            ).toBe(true);
          },
        );

        it("has a type of `text` with an htmlName matching the `passwd` token", () => {
          // Gmail-style name attribute. Catches the Gmail case without
          // relying on the English-language aria-label signal.
          const field = mock<AutofillField>({
            type: "text",
            htmlID: null,
            htmlName: "Passwd",
            placeholder: "",
            autoCompleteType: "",
          });

          expect(inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails)).toBe(
            true,
          );
        });

        it("qualifies a Gmail-shaped password input with Show-password checked", () => {
          // Gmail's password input with "Show password" checked: type flips
          // to text and autocomplete goes to "off", but aria-label and
          // name="Passwd" are stable signals.
          const field = mock<AutofillField>({
            type: "text",
            htmlID: null,
            htmlName: "Passwd",
            placeholder: "",
            autoCompleteType: "off",
            "label-aria": "Enter your password",
          });

          expect(inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails)).toBe(
            true,
          );
        });

        describe("does not have a parent form element", () => {
          it("is the only password field on the page, has one username field on the page, and has a non-disabled `autocompleteType` value", () => {
            pageDetails.forms = {};
            const field = mock<AutofillField>({
              type: "password",
              htmlID: "user-password",
              htmlName: "user-password",
              placeholder: "user-password",
              form: "",
              autoCompleteType: "current-password",
            });
            const usernameField = mock<AutofillField>({
              type: "text",
              htmlID: "user-username",
              htmlName: "user-username",
              placeholder: "user-username",
              autoCompleteType: "",
            });
            pageDetails.fields = [field, usernameField];

            expect(
              inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails),
            ).toBe(true);
          });
        });

        describe("has a parent form element", () => {
          let form: MockProxy<AutofillForm>;

          beforeEach(() => {
            form = mock<AutofillForm>({ opid: "validFormId" });
            pageDetails.forms = {
              validFormId: form,
            };
          });

          it("is the only password field within the form and has a visible username field", () => {
            const field = mock<AutofillField>({
              type: "password",
              htmlID: "user-password",
              htmlName: "user-password",
              placeholder: "user-password",
              form: "validFormId",
              autoCompleteType: "",
            });
            const secondPasswordField = mock<AutofillField>({
              type: "password",
              htmlID: "some-other-password",
              htmlName: "some-other-password",
              placeholder: "some-other-password",
              form: "anotherFormId",
              autoCompleteType: "",
            });
            const usernameField = mock<AutofillField>({
              type: "text",
              htmlID: "user-username",
              htmlName: "user-username",
              placeholder: "user-username",
              form: "validFormId",
              autoCompleteType: "",
            });
            pageDetails.fields = [field, secondPasswordField, usernameField];

            expect(
              inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails),
            ).toBe(true);
          });

          it("is the only password field within the form and has a non-disabled `autocompleteType` value", () => {
            const field = mock<AutofillField>({
              type: "password",
              htmlID: "user-password",
              htmlName: "user-password",
              placeholder: "user-password",
              form: "validFormId",
              autoCompleteType: "",
            });
            const secondPasswordField = mock<AutofillField>({
              type: "password",
              htmlID: "some-other-password",
              htmlName: "some-other-password",
              placeholder: "some-other-password",
              form: "anotherFormId",
              autoCompleteType: "",
            });
            pageDetails.fields = [field, secondPasswordField];

            expect(
              inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails),
            ).toBe(true);
          });
        });
      });
    });

    describe("qualifying a username field for a login form", () => {
      describe("an invalid username field", () => {
        ["username", "email"].forEach((autoCompleteType) => {
          it(`has a ${autoCompleteType} 'autoCompleteType' value when structured on a page with new password fields`, () => {
            const field = mock<AutofillField>({
              type: "text",
              autoCompleteType,
              htmlID: "user-username",
              htmlName: "user-username",
              placeholder: "user-username",
            });
            const passwordField = mock<AutofillField>({
              type: "password",
              autoCompleteType: "new-password",
              htmlID: "user-password",
              htmlName: "user-password",
              placeholder: "new password",
            });
            pageDetails.fields = [field, passwordField];

            expect(
              inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails),
            ).toBe(false);
          });
        });

        ["new", "change", "neue", "ändern", "register", "create", "registration"].forEach(
          (keyword) => {
            it(`has a keyword of ${keyword} that indicates a 'new or changed' username is being filled`, () => {
              const field = mock<AutofillField>({
                type: "text",
                autoCompleteType: "",
                htmlID: "user-username",
                htmlName: "user-username",
                placeholder: `${keyword} username`,
              });

              expect(
                inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails),
              ).toBe(false);
            });
          },
        );

        describe("carries a non-login signal", () => {
          it("is in a form whose htmlID contains a non-login keyword", () => {
            const field = mock<AutofillField>({
              type: "email",
              autoCompleteType: "",
              htmlID: "email",
              htmlName: "email",
              placeholder: "Your email",
              form: "validFormId",
            });
            pageDetails.forms = {
              validFormId: mock<AutofillForm>({
                opid: "validFormId",
                htmlID: "newsletter-signup",
                htmlName: "",
                htmlAction: "",
              }),
            };
            pageDetails.fields = [field];

            expect(
              inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails),
            ).toBe(false);
          });

          it("has a non-login keyword in its own placeholder even when the form is generic", () => {
            const field = mock<AutofillField>({
              type: "email",
              autoCompleteType: "",
              htmlID: "email",
              htmlName: "email",
              placeholder: "Newsletter email",
              form: "validFormId",
            });
            pageDetails.forms = {
              validFormId: mock<AutofillForm>({
                opid: "validFormId",
                htmlID: "form",
                htmlName: "form",
                htmlAction: "/submit",
              }),
            };
            pageDetails.fields = [field];

            expect(
              inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails),
            ).toBe(false);
          });

          it("has a sibling field carrying a non-login keyword in the same form", () => {
            const field = mock<AutofillField>({
              type: "email",
              autoCompleteType: "",
              htmlID: "email",
              htmlName: "email",
              placeholder: "Email",
              form: "validFormId",
            });
            const sibling = mock<AutofillField>({
              type: "checkbox",
              autoCompleteType: "",
              htmlID: "newsletter-optin",
              htmlName: "newsletter",
              placeholder: "",
              form: "validFormId",
            });
            pageDetails.forms = {
              validFormId: mock<AutofillForm>({
                opid: "validFormId",
                htmlID: "form",
                htmlName: "form",
                htmlAction: "/submit",
              }),
            };
            pageDetails.fields = [field, sibling];

            expect(
              inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails),
            ).toBe(false);
          });
        });

        describe("structural-ambiguity tie-breaker (single email-typed field, no password anywhere)", () => {
          it("disqualifies when the parent form's htmlClass carries an ambiguous keyword (e.g. 'subscribe')", () => {
            const field = mock<AutofillField>({
              type: "email",
              autoCompleteType: "",
              htmlID: "email",
              htmlName: "email",
              placeholder: "Your email",
              form: "validFormId",
            });
            pageDetails.forms = {
              validFormId: mock<AutofillForm>({
                opid: "validFormId",
                htmlID: "",
                htmlName: "",
                htmlAction: "",
                htmlClass: "subscribe-form",
                htmlAncestorHeadings: [],
              }),
            };
            pageDetails.fields = [field];

            expect(
              inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails),
            ).toBe(false);
          });

          it("disqualifies when ancestor heading text carries an ambiguous keyword", () => {
            const field = mock<AutofillField>({
              type: "email",
              autoCompleteType: "",
              htmlID: "email",
              htmlName: "email",
              placeholder: "Enter email address",
              form: "validFormId",
            });
            pageDetails.forms = {
              validFormId: mock<AutofillForm>({
                opid: "validFormId",
                htmlID: "",
                htmlName: "",
                htmlAction: "",
                htmlClass: "m-form__m-inputwrap",
                htmlAncestorHeadings: ["Subscribe to our newsletter"],
              }),
            };
            pageDetails.fields = [field];

            expect(
              inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails),
            ).toBe(false);
          });

          it("preserves the default-to-login behavior on legitimate multistep logins (no surrounding signals)", () => {
            const field = mock<AutofillField>({
              type: "email",
              autoCompleteType: "",
              htmlID: "user-email",
              htmlName: "user-email",
              placeholder: "Email",
              form: "validFormId",
            });
            pageDetails.forms = {
              validFormId: mock<AutofillForm>({
                opid: "validFormId",
                htmlID: "login",
                htmlName: "login",
                htmlAction: "/auth",
                htmlClass: "login-form",
                htmlAncestorHeadings: ["Sign in to your account"],
              }),
            };
            pageDetails.fields = [field];

            expect(
              inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails),
            ).toBe(true);
          });

          it("disqualifies a formless field whose own attributes carry an ambiguous keyword", () => {
            const field = mock<AutofillField>({
              type: "email",
              autoCompleteType: "",
              htmlID: "newsletter-email",
              htmlName: "email",
              placeholder: "Subscribe with your email",
              form: undefined,
            });
            pageDetails.forms = {};
            pageDetails.fields = [field];

            expect(
              inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails),
            ).toBe(false);
          });
        });

        describe("does not have a parent form element", () => {
          beforeEach(() => {
            pageDetails.forms = {};
          });

          it("is structured on a page with multiple password fields", () => {
            const field = mock<AutofillField>({
              type: "text",
              autoCompleteType: "",
              htmlID: "user-username",
              htmlName: "user-username",
              placeholder: "user-username",
            });
            const passwordField = mock<AutofillField>({
              type: "password",
              autoCompleteType: "current-password",
              htmlID: "user-password",
              htmlName: "user-password",
              placeholder: "user-password",
            });
            const secondPasswordField = mock<AutofillField>({
              type: "password",
              autoCompleteType: "current-password",
              htmlID: "some-other-password",
              htmlName: "some-other-password",
              placeholder: "some-other-password",
            });
            pageDetails.fields = [field, passwordField, secondPasswordField];

            expect(
              inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails),
            ).toBe(false);
          });
        });

        describe("has a parent form element", () => {
          let form: AutofillForm;

          beforeEach(() => {
            form = createAutofillFormMock({ opid: "validFormId" });
            pageDetails.forms = {
              validFormId: form,
            };
          });

          it("is structured on a page with no password fields and has a disabled `autoCompleteType` value", () => {
            const field = mock<AutofillField>({
              type: "text",
              autoCompleteType: "off",
              htmlID: "user-username",
              htmlName: "user-username",
              placeholder: "user-username",
              form: "validFormId",
            });
            pageDetails.fields = [field];

            expect(
              inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails),
            ).toBe(true);
          });

          it("is structured on a page with no password fields but has other types of fields in the form", () => {
            const field = mock<AutofillField>({
              type: "text",
              autoCompleteType: "",
              htmlID: "user-username",
              htmlName: "user-username",
              placeholder: "user-username",
              form: "validFormId",
            });
            const otherField = mock<AutofillField>({
              type: "number",
              autoCompleteType: "",
              htmlID: "some-other-field",
              htmlName: "some-other-field",
              placeholder: "some-other-field",
              form: "validFormId",
            });
            pageDetails.fields = [field, otherField];

            expect(
              inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails),
            ).toBe(false);
          });

          it("is structured on a page with no password fields and has a visible checkbox in the form", () => {
            const field = mock<AutofillField>({
              type: "text",
              autoCompleteType: "",
              htmlID: "username",
              htmlName: "username",
              placeholder: "username",
              form: "validFormId",
              viewable: true,
            });
            const checkboxField = mock<AutofillField>({
              type: "checkbox",
              autoCompleteType: "",
              htmlID: "cookie-agree",
              htmlName: "cookie-agree",
              placeholder: "",
              form: "validFormId",
              viewable: true,
            });
            pageDetails.fields = [field, checkboxField];

            expect(
              inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails),
            ).toBe(true);
          });

          it("is structured on a page with no password fields and has hidden textarea fields in the form", () => {
            const field = mock<AutofillField>({
              type: "email",
              autoCompleteType: "",
              htmlID: "email",
              htmlName: "email",
              placeholder: "",
              form: "validFormId",
              viewable: false,
            });
            const captchaTextarea1 = mock<AutofillField>({
              type: "textarea",
              autoCompleteType: "",
              htmlID: "g-recaptcha-response",
              htmlName: "g-recaptcha-response",
              placeholder: "",
              form: "validFormId",
              viewable: false,
            });
            const captchaTextarea2 = mock<AutofillField>({
              type: "textarea",
              autoCompleteType: "",
              htmlID: "h-captcha-response",
              htmlName: "h-captcha-response",
              placeholder: "",
              form: "validFormId",
              viewable: false,
            });
            pageDetails.fields = [field, captchaTextarea1, captchaTextarea2];

            expect(
              inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails),
            ).toBe(true);
          });

          it("is structured on a page with multiple viewable password fields", () => {
            const field = mock<AutofillField>({
              type: "text",
              autoCompleteType: "",
              htmlID: "user-username",
              htmlName: "user-username",
              placeholder: "user-username",
              form: "validFormId",
            });
            const passwordField = mock<AutofillField>({
              type: "password",
              autoCompleteType: "current-password",
              htmlID: "user-password",
              htmlName: "user-password",
              placeholder: "user-password",
              form: "validFormId",
            });
            const secondPasswordField = mock<AutofillField>({
              type: "password",
              autoCompleteType: "current-password",
              htmlID: "some-other-password",
              htmlName: "some-other-password",
              placeholder: "some-other-password",
              form: "validFormId",
            });
            pageDetails.fields = [field, passwordField, secondPasswordField];

            expect(
              inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails),
            ).toBe(false);
          });

          it("will not exclude a field by autocomplete type when it is the only viewable password field on the page", () => {
            const field = mock<AutofillField>({
              type: "text",
              autoCompleteType: "off",
              htmlID: "user-username",
              htmlName: "user-username",
              placeholder: "user-username",
              form: "validFormId",
            });
            const passwordField = mock<AutofillField>({
              type: "password",
              autoCompleteType: "current-password",
              htmlID: "user-password",
              htmlName: "user-password",
              placeholder: "user-password",
              form: "validFormId",
              viewable: false,
            });
            const secondPasswordField = mock<AutofillField>({
              type: "password",
              autoCompleteType: "current-password",
              htmlID: "second-password",
              htmlName: "second-password",
              placeholder: "second-password",
              form: "validFormId",
              viewable: false,
            });
            pageDetails.fields = [field, passwordField, secondPasswordField];

            expect(
              inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails),
            ).toBe(true);
          });
        });
      });

      describe("a valid username field", () => {
        ["username", "email"].forEach((autoCompleteType) => {
          it(`has a ${autoCompleteType} 'autoCompleteType' value`, () => {
            const field = mock<AutofillField>({
              type: "text",
              autoCompleteType,
              htmlID: "user-username",
              htmlName: "user-username",
              placeholder: "user-username",
            });
            const passwordField = mock<AutofillField>({
              type: "password",
              autoCompleteType: "current-password",
              htmlID: "user-password",
              htmlName: "user-password",
              placeholder: "user-password",
            });
            pageDetails.fields = [field, passwordField];

            expect(
              inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails),
            ).toBe(true);
          });
        });

        describe("does not have a parent form element", () => {
          beforeEach(() => {
            pageDetails.forms = {};
          });

          it("is structured on a page with a single visible password field", () => {
            const field = mock<AutofillField>({
              type: "text",
              autoCompleteType: "off",
              htmlID: "user-username",
              htmlName: "user-username",
              placeholder: "user-username",
            });
            const passwordField = mock<AutofillField>({
              type: "password",
              autoCompleteType: "current-password",
              htmlID: "user-password",
              htmlName: "user-password",
              placeholder: "user-password",
            });
            pageDetails.fields = [field, passwordField];

            expect(
              inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails),
            ).toBe(true);
          });

          it("is structured on a page with a single non-visible password field", () => {
            const field = mock<AutofillField>({
              type: "text",
              autoCompleteType: "off",
              htmlID: "user-username",
              htmlName: "user-username",
              placeholder: "user-username",
            });
            const passwordField = mock<AutofillField>({
              type: "password",
              autoCompleteType: "current-password",
              htmlID: "user-password",
              htmlName: "user-password",
              placeholder: "user-password",
              viewable: false,
            });
            pageDetails.fields = [field, passwordField];

            expect(
              inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails),
            ).toBe(true);
          });

          it("has a non-disabled autoCompleteType and is structured on a page with no other password fields", () => {
            const field = mock<AutofillField>({
              type: "text",
              autoCompleteType: "",
              htmlID: "user-username",
              htmlName: "user-username",
              placeholder: "user-username",
            });

            expect(
              inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails),
            ).toBe(true);
          });
        });

        describe("has a parent form element", () => {
          let form: MockProxy<AutofillForm>;

          beforeEach(() => {
            form = mock<AutofillForm>({ opid: "validFormId" });
            pageDetails.forms = {
              validFormId: form,
            };
          });

          it("is structured on a page with a single password field", () => {
            const field = mock<AutofillField>({
              type: "text",
              autoCompleteType: "",
              htmlID: "user-username",
              htmlName: "user-username",
              placeholder: "user-username",
              form: "validFormId",
            });
            const passwordField = mock<AutofillField>({
              type: "password",
              autoCompleteType: "current-password",
              htmlID: "user-password",
              htmlName: "user-password",
              placeholder: "user-password",
              form: "validFormId",
            });
            pageDetails.fields = [field, passwordField];

            expect(
              inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails),
            ).toBe(true);
          });

          it("is structured on a page with a with no visible password fields and a non-disabled autocomplete type", () => {
            const field = mock<AutofillField>({
              type: "text",
              autoCompleteType: "",
              htmlID: "user-username",
              htmlName: "user-username",
              placeholder: "user-username",
              form: "validFormId",
            });
            const passwordField = mock<AutofillField>({
              type: "password",
              autoCompleteType: "current-password",
              htmlID: "user-password",
              htmlName: "user-password",
              placeholder: "user-password",
              form: "validFormId",
              viewable: false,
            });
            pageDetails.fields = [field, passwordField];

            expect(
              inlineMenuFieldQualificationService.isFieldForLoginForm(field, pageDetails),
            ).toBe(true);
          });
        });
      });
    });
  });

  describe("isFieldForCreditCardForm", () => {
    describe("an invalid credit card field", () => {
      it("has reference to a `new field` keyword", () => {
        const field = mock<AutofillField>({
          placeholder: "new credit card",
        });

        expect(
          inlineMenuFieldQualificationService.isFieldForCreditCardForm(field, pageDetails),
        ).toBe(false);
      });

      describe("does not have a parent form", () => {
        it("has no credit card number fields in the page details", () => {
          const field = mock<AutofillField>({
            placeholder: "name",
          });
          const secondField = mock<AutofillField>({
            placeholder: "card cvv",
            autoCompleteType: "cc-csc",
          });
          pageDetails.forms = {};
          pageDetails.fields = [field, secondField];

          expect(
            inlineMenuFieldQualificationService.isFieldForCreditCardForm(field, pageDetails),
          ).toBe(false);
        });

        it("has no credit card cvv fields in the page details", () => {
          const field = mock<AutofillField>({
            placeholder: "name",
          });
          const secondField = mock<AutofillField>({
            placeholder: "card number",
            autoCompleteType: "cc-number",
          });
          pageDetails.forms = {};
          pageDetails.fields = [field, secondField];

          expect(
            inlineMenuFieldQualificationService.isFieldForCreditCardForm(field, pageDetails),
          ).toBe(false);
        });
      });

      describe("has a parent form", () => {
        let form: MockProxy<AutofillForm>;

        beforeEach(() => {
          form = mock<AutofillForm>({ opid: "validFormId" });
          pageDetails.forms = {
            validFormId: form,
          };
        });

        it("does not have a credit card number field within the same form", () => {
          const field = mock<AutofillField>({
            placeholder: "name",
            form: "validFormId",
          });
          const cardCvvField = mock<AutofillField>({
            placeholder: "card cvv",
            autoCompleteType: "cc-csc",
            form: "validFormId",
          });
          pageDetails.fields = [field, cardCvvField];

          expect(
            inlineMenuFieldQualificationService.isFieldForCreditCardForm(field, pageDetails),
          ).toBe(false);
        });

        it("does not contain a cvv field within the same form", () => {
          const field = mock<AutofillField>({
            placeholder: "name",
            form: "validFormId",
          });
          const cardNumberField = mock<AutofillField>({
            placeholder: "card number",
            autoCompleteType: "cc-number",
            form: "validFormId",
          });

          pageDetails.fields = [field, cardNumberField];

          expect(
            inlineMenuFieldQualificationService.isFieldForCreditCardForm(field, pageDetails),
          ).toBe(false);
        });
      });
    });

    describe("a valid credit card field", () => {
      describe("does not have a parent form", () => {
        it("is structured on a page with a single credit card number field and a single cvv field", () => {
          const field = mock<AutofillField>({
            placeholder: "name",
          });
          const cardNumberField = mock<AutofillField>({
            placeholder: "card number",
            autoCompleteType: "cc-number",
          });
          const cardCvvField = mock<AutofillField>({
            placeholder: "card cvv",
            autoCompleteType: "cc-csc",
          });
          pageDetails.forms = {};
          pageDetails.fields = [field, cardNumberField, cardCvvField];

          expect(
            inlineMenuFieldQualificationService.isFieldForCreditCardForm(field, pageDetails),
          ).toBe(true);
        });
      });

      describe("has a parent form", () => {
        let form: MockProxy<AutofillForm>;

        beforeEach(() => {
          form = mock<AutofillForm>({ opid: "validFormId" });
          pageDetails.forms = {
            validFormId: form,
          };
        });

        it("has a credit card number field and cvv field structured within the same form", () => {
          const field = mock<AutofillField>({
            placeholder: "name",
            form: "validFormId",
          });
          const cardNumberField = mock<AutofillField>({
            placeholder: "card number",
            autoCompleteType: "cc-number",
            form: "validFormId",
          });
          const cardCvvField = mock<AutofillField>({
            placeholder: "card cvv",
            autoCompleteType: "cc-csc",
            form: "validFormId",
          });
          pageDetails.fields = [field, cardNumberField, cardCvvField];

          expect(
            inlineMenuFieldQualificationService.isFieldForCreditCardForm(field, pageDetails),
          ).toBe(true);
        });
      });
    });
  });

  describe("isFieldForSshKeyForm", () => {
    it("qualifies a GitHub-shaped public key textarea via algorithm placeholder", () => {
      const field = mock<AutofillField>({
        tagName: "textarea",
        htmlName: "ssh_key[key]",
        htmlID: "ssh_key_key",
        placeholder: "Begins with 'ssh-rsa', 'ssh-ed25519'",
      });
      pageDetails.fields = [field];

      expect(inlineMenuFieldQualificationService.isFieldForSshKeyForm(field, pageDetails)).toBe(
        true,
      );
    });

    it("qualifies a GitLab-shaped public key textarea via data-supported-algorithms", () => {
      const field = mock<AutofillField>({
        tagName: "textarea",
        htmlName: "key[key]",
        htmlID: "key_key",
        dataSetValues: 'supportedAlgorithms: ["ssh-rsa","ssh-ed25519"]',
      });
      pageDetails.fields = [field];

      expect(inlineMenuFieldQualificationService.isFieldForSshKeyForm(field, pageDetails)).toBe(
        true,
      );
    });

    it("qualifies a title input when a public key field is present on the page", () => {
      const publicKeyField = mock<AutofillField>({
        tagName: "textarea",
        htmlName: "ssh_key[key]",
        placeholder: "Begins with 'ssh-rsa'",
        form: "validFormId",
      });
      const titleField = mock<AutofillField>({
        tagName: "input",
        type: "text",
        htmlName: "ssh_key[title]",
        form: "validFormId",
      });
      pageDetails.fields = [publicKeyField, titleField];

      expect(
        inlineMenuFieldQualificationService.isFieldForSshKeyForm(titleField, pageDetails),
      ).toBe(true);
    });

    it("does not qualify a title input when no public key field is present", () => {
      const titleField = mock<AutofillField>({
        tagName: "input",
        type: "text",
        htmlName: "ssh_key[title]",
        form: "validFormId",
      });
      pageDetails.fields = [titleField];

      expect(
        inlineMenuFieldQualificationService.isFieldForSshKeyForm(titleField, pageDetails),
      ).toBe(false);
    });

    it("does not qualify a single-line api_key input", () => {
      const field = mock<AutofillField>({
        tagName: "input",
        type: "text",
        htmlName: "api_key",
        htmlID: "api_key",
      });
      pageDetails.fields = [field];

      expect(inlineMenuFieldQualificationService.isFieldForSshKeyForm(field, pageDetails)).toBe(
        false,
      );
    });

    it("does not qualify a generic comment textarea", () => {
      const field = mock<AutofillField>({
        tagName: "textarea",
        htmlName: "comment",
        htmlID: "comment",
        placeholder: "Leave a comment",
      });
      pageDetails.fields = [field];

      expect(inlineMenuFieldQualificationService.isFieldForSshKeyForm(field, pageDetails)).toBe(
        false,
      );
    });
  });

  describe("isFieldForAccountCreationForm", () => {
    it("validates a field for an account creation if the field is formless but at least one new password field exists in the page details", () => {
      const field = mock<AutofillField>({
        placeholder: "username",
        autoCompleteType: "username",
        type: "text",
        htmlName: "username",
        htmlID: "username",
      });
      const passwordField = mock<AutofillField>({
        placeholder: "new password",
        autoCompleteType: "new-password",
        type: "password",
        htmlName: "new-password",
        htmlID: "new-password",
      });
      pageDetails.forms = {};
      pageDetails.fields = [field, passwordField];

      expect(
        inlineMenuFieldQualificationService.isFieldForAccountCreationForm(field, pageDetails),
      ).toBe(true);
    });

    it("validates a field for an account creation if the field is formless and contains an account creation keyword", () => {
      const field = mock<AutofillField>({
        placeholder: "register username",
        autoCompleteType: "username",
        type: "text",
        htmlName: "username",
        htmlID: "username",
      });
      pageDetails.forms = {};
      pageDetails.fields = [field];

      expect(
        inlineMenuFieldQualificationService.isFieldForAccountCreationForm(field, pageDetails),
      ).toBe(true);
    });
  });

  describe("isFieldForIdentityUsername", () => {
    it("returns true if the field contains a keyword indicating that it is for a username field", () => {
      const field = mock<AutofillField>({
        placeholder: "user-name",
        autoCompleteType: "",
        type: "text",
        htmlName: "user-name",
        htmlID: "user-name",
      });

      expect(inlineMenuFieldQualificationService.isFieldForIdentityUsername(field)).toBe(true);
    });
  });

  describe("isEmailField", () => {
    it("returns true if the field type is of `email`", () => {
      const field = mock<AutofillField>({
        placeholder: "email",
        autoCompleteType: "",
        type: "email",
        htmlName: "email",
        htmlID: "email",
      });

      expect(inlineMenuFieldQualificationService.isEmailField(field)).toBe(true);
    });

    it("returns false if the field qualifies as a TOTP field", () => {
      const field = mock<AutofillField>({
        placeholder: "Security code",
        autoCompleteType: "on",
        type: "text",
        htmlName: "otp",
        htmlID: "otp",
      });

      expect(inlineMenuFieldQualificationService.isEmailField(field)).toBe(false);
    });
  });

  describe("hasCurrentPasswordAutocomplete", () => {
    it("returns true when the autocomplete attribute contains `current-password`", () => {
      const field = mock<AutofillField>({
        type: "password",
        autoCompleteType: "current-password",
      });

      expect(inlineMenuFieldQualificationService.hasCurrentPasswordAutocomplete(field)).toBe(true);
    });

    it("returns false when the autocomplete attribute is `new-password`", () => {
      const field = mock<AutofillField>({
        type: "password",
        autoCompleteType: "new-password",
      });

      expect(inlineMenuFieldQualificationService.hasCurrentPasswordAutocomplete(field)).toBe(false);
    });

    it("returns false when the autocomplete attribute is missing", () => {
      const field = mock<AutofillField>({
        type: "password",
        autoCompleteType: "",
      });

      expect(inlineMenuFieldQualificationService.hasCurrentPasswordAutocomplete(field)).toBe(false);
    });
  });

  // Keykeeper: a sign-in form's other text field, known by its label, gets the
  // logins' menu, for a custom field of that name (keykeeper/label-match.ts).
  describe("Keykeeper: isLabelFieldForLoginForm", () => {
    const field = (custom: Partial<AutofillField>) =>
      createAutofillFieldMock({
        htmlName: "",
        "label-left": "",
        "label-right": "",
        "label-top": "",
        "label-aria": "",
        placeholder: "",
        title: "",
        form: "f",
        autoCompleteType: "",
        ...custom,
      });
    // The bank's sign-in: a customer number, then the username, then the password.
    const customerNumber = () =>
      field({ opid: "c", elementNumber: 0, htmlID: "custno", "label-tag": "Customer number" });
    const username = () =>
      field({ opid: "u", elementNumber: 1, htmlID: "username", "label-tag": "Username" });
    const password = (custom: Partial<AutofillField> = {}) =>
      field({
        opid: "p",
        elementNumber: 2,
        htmlID: "password",
        type: "password",
        "label-tag": "Password",
        autoCompleteType: "current-password",
        ...custom,
      });
    const page = (fields: AutofillField[]) =>
      ({
        forms: { f: createAutofillFormMock({ opid: "f" }) },
        fields,
      }) as unknown as AutofillPageDetails;
    const qualifies = (target: AutofillField, fields: AutofillField[]) =>
      inlineMenuFieldQualificationService.isLabelFieldForLoginForm(target, page(fields));

    it("is a text field with a label of its own in a sign-in form, not the username", () => {
      const target = customerNumber();
      expect(qualifies(target, [target, username(), password()])).toBe(true);
      // Upstream's username field, and ours just before the password, keep their own menu.
      const user = username();
      expect(qualifies(user, [customerNumber(), user, password()])).toBe(false);
    });

    it("isn't one in a form with no password, a new password, or two", () => {
      const target = customerNumber();
      expect(qualifies(target, [target, username()])).toBe(false);
      expect(
        qualifies(target, [target, username(), password({ autoCompleteType: "new-password" })]),
      ).toBe(false);
      expect(
        qualifies(target, [target, username(), password(), password({ opid: "p2", htmlID: "p2" })]),
      ).toBe(false);
    });

    it("isn't one in another form than the password's", () => {
      const target = { ...customerNumber(), form: "g" };
      expect(qualifies(target, [target, username(), password()])).toBe(false);
    });

    it("isn't one without a label that says what it is", () => {
      const generic = { ...customerNumber(), "label-tag": "Code" };
      expect(qualifies(generic, [generic, username(), password()])).toBe(false);
      const unlabeled = { ...customerNumber(), "label-tag": "" };
      expect(qualifies(unlabeled, [unlabeled, username(), password()])).toBe(false);
    });

    it("isn't one upstream leaves alone, or one whose autocomplete hint says what it is", () => {
      for (const custom of [
        { type: "search" },
        { type: "checkbox" },
        { htmlID: "captcha" },
        { viewable: false },
        { readonly: true },
        { autoCompleteType: "one-time-code" },
        { autoCompleteType: "postal-code" },
      ] as Partial<AutofillField>[]) {
        const target = { ...customerNumber(), ...custom };
        expect(qualifies(target, [target, username(), password()])).toBe(false);
      }
    });
  });

  // Keykeeper: address fields known only by name or label get the identities'
  // menu, in a form that asks for an address (keykeeper/address-fields.ts).
  describe("Keykeeper: isFieldForIdentityForm, for address fields with no autocomplete hint", () => {
    const field = (id: string, label: string, custom: Partial<AutofillField> = {}) =>
      createAutofillFieldMock({
        opid: id,
        htmlID: id,
        htmlName: id,
        htmlClass: "",
        title: "",
        "label-tag": label,
        "label-aria": "",
        "label-left": "",
        "label-top": "",
        placeholder: "",
        autoCompleteType: "",
        form: "checkout",
        ...custom,
      });
    const fields = [
      field("street", "Street address", { tagName: "textarea", type: "textarea" }),
      field("city", "City"),
      field("state", "State", { tagName: "select", type: "select-one" }),
      field("zip", "ZIP code"),
      field("country", "Country", { tagName: "select", type: "select-one" }),
      field("fullname", "Full name"),
    ];

    it("qualifies each field of a form that asks for an address", () => {
      pageDetails.fields = fields;
      for (const f of fields) {
        expect([
          f.opid,
          inlineMenuFieldQualificationService.isFieldForIdentityForm(f, pageDetails),
        ]).toEqual([f.opid, true]);
      }
    });

    it("never qualifies a search box or a comment field there, or a lone city box", () => {
      const search = field("q", "Search");
      const comments = field("comments", "Comments", { tagName: "textarea", type: "textarea" });
      pageDetails.fields = [...fields, search, comments];
      expect(inlineMenuFieldQualificationService.isFieldForIdentityForm(search, pageDetails)).toBe(
        false,
      );
      expect(
        inlineMenuFieldQualificationService.isFieldForIdentityForm(comments, pageDetails),
      ).toBe(false);

      const city = field("city", "City", { form: null });
      pageDetails.fields = [city];
      expect(inlineMenuFieldQualificationService.isFieldForIdentityForm(city, pageDetails)).toBe(
        false,
      );
    });
  });

  // Keykeeper: a one-time code box masked like a password is a code box for
  // the menu, never a password field (keykeeper/code-field-fill.ts).
  describe("Keykeeper: a code box masked like a password", () => {
    const field = (opid: string, elementNumber: number, custom: Partial<AutofillField> = {}) =>
      createAutofillFieldMock({
        opid,
        elementNumber,
        htmlID: opid,
        htmlName: opid,
        htmlClass: "",
        title: "",
        "label-left": "",
        "label-right": "",
        "label-top": "",
        "label-tag": "",
        "label-aria": "",
        placeholder: "",
        autoCompleteType: "",
        maxLength: 999,
        form: "f",
        ...custom,
      });
    const username = () => field("username", 0, { "label-tag": "Username" });
    const password = () => field("password", 1, { type: "password", "label-tag": "Password" });
    const bare = () =>
      field("f1", 2, { type: "password", "label-tag": "Enter the 6-digit code we sent you" });
    const verification = () =>
      field("verification", 2, { type: "password", "label-tag": "Verification", maxLength: 6 });
    const page = (fields: AutofillField[]) => {
      pageDetails.forms = { f: createAutofillFormMock({ opid: "f" }) };
      pageDetails.fields = fields;
      return pageDetails;
    };

    it("is a one-time code field, never a password field", () => {
      for (const code of [bare(), verification()]) {
        expect(inlineMenuFieldQualificationService.isTotpField(code)).toBe(true);
        expect(inlineMenuFieldQualificationService.isCurrentPasswordField(code)).toBe(false);
      }
      expect(inlineMenuFieldQualificationService.isTotpField(password())).toBe(false);
      const pin = field("pin", 2, { type: "password", "label-tag": "PIN", maxLength: 4 });
      expect(inlineMenuFieldQualificationService.isTotpField(pin)).toBe(false);
    });

    it("gets the logins' codes in its menu, alone or beside a password", () => {
      inlineMenuFieldQualificationService["premiumEnabled"] = true;
      expect(
        inlineMenuFieldQualificationService.isFieldForLoginForm(bare(), page([username(), bare()])),
      ).toBe(true);
      // Short and masked, it looks like a PIN beside the password too.
      expect(
        inlineMenuFieldQualificationService.isFieldForLoginForm(
          verification(),
          page([username(), password(), verification()]),
        ),
      ).toBe(true);
    });

    it("gets no logins' menu where codes don't show", () => {
      inlineMenuFieldQualificationService["premiumEnabled"] = false;
      expect(
        inlineMenuFieldQualificationService.isFieldForLoginForm(bare(), page([username(), bare()])),
      ).toBe(false);
    });
  });
});
