import {
  anyFailsValidation,
  anyMarkedInvalid,
  asksAuthenticatorCode,
  changedMessages,
  confirmMessages,
  errorMessages,
  findSubmitButton,
  hasCaptcha,
  personAsk,
  restOfFormInvalid,
  SIGN_IN_WORDS,
  signOutShown,
  signShown,
  stopSign,
} from "./password-change-page";

function page(html: string): Document {
  document.body.innerHTML = html;
  return document;
}

describe("Keykeeper password change: what the page says", () => {
  afterEach(() => (document.body.innerHTML = ""));

  describe("CAPTCHAs", () => {
    it("knows the usual widgets and anything called a captcha", () => {
      for (const html of [
        `<div class="g-recaptcha" data-sitekey="k"></div>`,
        `<div class="h-captcha"></div>`,
        `<div class="cf-turnstile"></div>`,
        `<iframe src="https://www.example.test/recaptcha/api2/anchor"></iframe>`,
        `<iframe title="Widget containing a Cloudflare security challenge"
           src="https://challenges.cloudflare.com/x"></iframe>`,
        `<input name="captcha_answer">`,
        `<label><input type="checkbox"> I'm not a robot</label>`,
      ]) {
        expect(hasCaptcha(page(html))).toBe(true);
      }
    });

    it("isn't fooled by a plain form", () => {
      expect(
        hasCaptcha(page(`<form><input type="password" id="new"><button>Save</button></form>`)),
      ).toBe(false);
    });
  });

  describe("messages", () => {
    it("counts messages that the password changed, in the places pages say how it went", () => {
      expect(changedMessages(page(`<h1>Your password has been changed</h1>`))).toBe(1);
      expect(changedMessages(page(`<p role="status">Password updated.</p>`))).toBe(1);
      expect(
        changedMessages(page(`<div class="alert alert-success">We saved your new password</div>`)),
      ).toBe(1);
    });

    it("doesn't take a button, a link, or a hidden message for one", () => {
      expect(changedMessages(page(`<button>Change password</button><a>Update password</a>`))).toBe(
        0,
      );
      expect(changedMessages(page(`<p>Your password was changed</p>`))).toBe(0);
      expect(changedMessages(page(`<h2 hidden>Password changed</h2>`))).toBe(0);
      expect(changedMessages(page(`<h2 style="display: none">Password changed</h2>`))).toBe(0);
    });

    it("finds a message to check email or a phone", () => {
      expect(
        confirmMessages(page(`<p>We've sent you an email. Check your inbox to finish.</p>`)),
      ).toBe(2);
      expect(confirmMessages(page(`<p>Change your password below.</p>`))).toBe(0);
    });

    it("finds errors, but not messages that it worked", () => {
      const doc = page(`
        <p role="alert">Choose a password you haven't used before.</p>
        <span class="field-error"></span>
        <div class="error-summary" hidden>Old error</div>
        <div role="alert">Password changed</div>`);
      expect(errorMessages(doc)).toEqual(["Choose a password you haven't used before."]);
    });

    it("reads a field marked invalid, and the browser's own validation", () => {
      const doc = page(`
        <input type="password" id="a" aria-invalid="true">
        <input type="password" id="b" pattern="[0-9]+" value="abc">
        <input type="password" id="c" value="ok">`);
      const [a, b, c] = ["a", "b", "c"].map((id) => doc.getElementById(id));
      expect(anyMarkedInvalid([a])).toBe(true);
      expect(anyMarkedInvalid([b, c])).toBe(false);
      expect(anyFailsValidation([b])).toBe(true);
      expect(anyFailsValidation([c])).toBe(false);
    });

    it("finds what else in a form would stop it submitting", () => {
      const doc = page(`
        <form id="f">
          <input type="password" id="new" required>
          <input type="checkbox" id="agree" required>
        </form>`);
      const form = doc.getElementById("f") as HTMLFormElement;
      const ours = [doc.getElementById("new")!];
      (ours[0] as HTMLInputElement).value = "filled";
      expect(restOfFormInvalid(form, ours)).toBe(true);
      (doc.getElementById("agree") as HTMLInputElement).checked = true;
      expect(restOfFormInvalid(form, ours)).toBe(false);
      expect(restOfFormInvalid(null, ours)).toBe(false);
    });
  });

  describe("the submit button", () => {
    const newField = (doc: Document) => doc.getElementById("new")!;

    it("is the form's only submit button", () => {
      const doc = page(`<form id="f"><input type="password" id="new">
        <button type="button" aria-label="Show password"></button>
        <button>Save</button></form>`);
      const form = doc.getElementById("f") as HTMLFormElement;
      expect(findSubmitButton(form, newField(doc))?.textContent).toBe("Save");
    });

    it("is the one whose words say it saves, when there are several", () => {
      const doc = page(`<form id="f"><input type="password" id="new">
        <button>Cancel</button>
        <button id="eye"></button>
        <button>Change password</button></form>`);
      const form = doc.getElementById("f") as HTMLFormElement;
      expect(findSubmitButton(form, newField(doc))?.textContent).toBe("Change password");
    });

    it("is none when it isn't clear, so the person presses it", () => {
      const doc = page(`<form id="f"><input type="password" id="new">
        <button>Update password</button><button>Save changes</button></form>`);
      expect(
        findSubmitButton(doc.getElementById("f") as HTMLFormElement, newField(doc)),
      ).toBeNull();
      const none = page(`<form id="f"><input type="password" id="new"></form>`);
      expect(
        findSubmitButton(none.getElementById("f") as HTMLFormElement, newField(none)),
      ).toBeNull();
    });

    it("never presses a disabled or hidden button", () => {
      const doc = page(`<form id="f"><input type="password" id="new">
        <button disabled>Save</button><button hidden>Save</button></form>`);
      expect(
        findSubmitButton(doc.getElementById("f") as HTMLFormElement, newField(doc)),
      ).toBeNull();
    });

    it("looks up from fields outside a form", () => {
      const doc = page(`<div><div><input type="password" id="new"></div>
        <div role="button">Set password</div></div>`);
      expect(findSubmitButton(null, newField(doc))?.textContent).toBe("Set password");
    });
  });

  describe("a recipe's signs", () => {
    it("shows by an element, a text, or the path", () => {
      const doc = page(`<div class="done">All set</div>`);
      expect(signShown(doc, { selector: ".done" })).toBe(true);
      expect(signShown(doc, { selector: ".missing" })).toBe(false);
      expect(signShown(doc, { selector: "::not a selector" })).toBe(false);
      expect(signShown(doc, { text: "all set" })).toBe(true);
      expect(signShown(doc, { path: doc.location.pathname })).toBe(true);
      expect(signShown(doc, { path: "/elsewhere" })).toBe(false);
      expect(signShown(doc, null)).toBe(false);
    });
  });

  describe("what a batch's site wants from the person (Change several)", () => {
    it("names what the page asks for, by its words", () => {
      const asks: [string, string][] = [
        ["We sent a code to your phone number ending in 42.", "sms"],
        ["Enter the code from the text message we sent.", "sms"],
        ["We emailed a 6-digit code to your email address.", "emailCode"],
        ["Check your email and click the link to confirm.", "emailLink"],
        ["We sent a push notification to your phone.", "push"],
        ["Open the app and approve the sign-in request.", "push"],
        ["Approve this from your other device.", "device"],
        ["Insert your security key and touch it.", "securityKey"],
        ["Use your passkey to continue.", "passkey"],
      ];
      for (const [text, ask] of asks) {
        expect(personAsk(page(`<p>${text}</p>`))).toBe(ask);
      }
      expect(personAsk(page(`<h1>Account settings</h1><p>Change your password.</p>`))).toBeNull();
    });

    it("knows a code from an authenticator app, and never one also sent by text or email", () => {
      expect(
        asksAuthenticatorCode(page(`<p>Enter the 6-digit code from your authenticator app.</p>`)),
      ).toBe(true);
      expect(
        asksAuthenticatorCode(
          page(`<p>Use your authenticator app, or the code we sent by text message.</p>`),
        ),
      ).toBe(false);
      expect(asksAuthenticatorCode(page(`<p>Enter the code.</p>`))).toBe(false);
    });

    it("reads the site's signs to stop where a page says how things went, not elsewhere", () => {
      expect(stopSign(page(`<p role="alert">Too many attempts. Try again later.</p>`))).toBe(
        "tooMany",
      );
      expect(stopSign(page(`<div class="error">Your account has been locked.</div>`))).toBe(
        "accountLocked",
      );
      expect(stopSign(page(`<p role="status">We noticed suspicious activity.</p>`))).toBe(
        "suspicious",
      );
      // A heading or the page's text elsewhere isn't a sign.
      expect(stopSign(page(`<h2>Suspicious activity alerts</h2><p>Too many attempts?</p>`))).toBeNull();
    });

    it("finds a sign-in or verify button by its words", () => {
      const doc = page(`<div><input type="password" id="p"><button type="button">Show</button>
        <button type="button">Continue</button></div>`);
      const button = findSubmitButton(null, doc.getElementById("p")!, SIGN_IN_WORDS);
      expect(button?.textContent).toBe("Continue");
    });
  });

  describe("the sign that someone is signed in (Check sign-in)", () => {
    it("is something shown to sign out with", () => {
      expect(signOutShown(page(`<a href="/logout">Sign out</a>`))).toBe(true);
      expect(signOutShown(page(`<button aria-label="Log out"></button>`))).toBe(true);
      expect(signOutShown(page(`<button>Logout</button>`))).toBe(true);
      expect(signOutShown(page(`<button>Log in</button>`))).toBe(false);
      expect(signOutShown(page(`<a href="/logout" hidden>Sign out</a>`))).toBe(false);
      expect(signOutShown(page(`<p>Sign out of other devices from Settings.</p>`))).toBe(false);
    });
  });
});
