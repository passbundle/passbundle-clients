import { pageShowsRefusedSignIn } from "./sign-in-refused";

describe("pageShowsRefusedSignIn", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it.each([
    [
      "the sign-in page back, with an alert",
      `<form><p role="alert">That password isn't right.</p>
        <input id="username" value="tam" /><input id="password" type="password" /></form>`,
    ],
    [
      "the password field marked invalid",
      `<form><input id="username" /><input id="password" type="password" aria-invalid="true" /></form>`,
    ],
    [
      "an error message beside the form, in another language",
      `<form><div class="form-error">Mot de passe incorrect.</div>
        <input type="password" /></form>`,
    ],
  ])("is true for %s", (_, html) => {
    document.body.innerHTML = html;

    expect(pageShowsRefusedSignIn()).toBe(true);
  });

  it.each([
    ["a welcome page", `<h1>Welcome back</h1><p role="alert">You have 2 new messages.</p>`],
    [
      "a change-password form that says the password changed",
      `<form><p role="alert">Your password has been changed.</p><input type="password" /></form>`,
    ],
    ["a code step, masked like a password", `<form><label>Code</label><input type="password" /></form>`],
    ["the sign-in page with an empty alert box", `<form><p role="alert"></p><input type="password" /></form>`],
    [
      "an error that isn't shown",
      `<form><p role="alert" hidden>Wrong password.</p><input type="password" /></form>`,
    ],
    [
      "an error beside a password field that isn't shown",
      `<p role="alert">Wrong password.</p><form hidden><input type="password" /></form>`,
    ],
  ])("is false for %s", (_, html) => {
    document.body.innerHTML = html;

    expect(pageShowsRefusedSignIn()).toBe(false);
  });
});
