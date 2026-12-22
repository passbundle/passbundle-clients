import { USERNAME_STEP_LIFETIME_MS, UsernameSteps } from "./username-steps";

const submission = (uri: string, username: string, password = "", newPassword = "") => ({
  uri,
  username,
  password,
  newPassword,
});

describe("UsernameSteps", () => {
  let now: number;
  let steps: UsernameSteps;

  beforeEach(() => {
    now = 1_000_000;
    steps = new UsernameSteps(() => now);
  });

  it("gives a password page's submission the username its first page sent", () => {
    steps.apply(1, submission("https://id.birch-mail.test/username", "bo@birch-mail.test"));

    expect(steps.apply(1, submission("https://id.birch-mail.test/password", "", "birch-1"))).toEqual(
      submission("https://id.birch-mail.test/password", "bo@birch-mail.test", "birch-1"),
    );
  });

  it("gives it to a new password too, and on another page of the same site", () => {
    steps.apply(1, submission("https://www.birch-mail.test/start", "bo"));

    expect(steps.apply(1, submission("https://id.birch-mail.test/create", "", "", "new-1"))).toEqual(
      submission("https://id.birch-mail.test/create", "bo", "", "new-1"),
    );
  });

  it("keeps a submission's own username", () => {
    steps.apply(1, submission("https://id.birch-mail.test/username", "bo"));

    expect(steps.apply(1, submission("https://id.birch-mail.test/sign-in", "cy", "birch-1"))).toEqual(
      submission("https://id.birch-mail.test/sign-in", "cy", "birch-1"),
    );
  });

  it("never gives it to another site, another tab, or after the lifetime", () => {
    steps.apply(1, submission("https://id.birch-mail.test/username", "bo"));
    const later = submission("https://id.birch-mail.test/password", "", "birch-1");

    expect(steps.apply(1, submission("https://phish.test/password", "", "birch-1")).username).toBe("");
    expect(steps.apply(2, later).username).toBe("");
    now += USERNAME_STEP_LIFETIME_MS + 1;
    expect(steps.apply(1, later).username).toBe("");
  });

  it("forgets a tab", () => {
    steps.apply(1, submission("https://id.birch-mail.test/username", "bo"));
    steps.forget(1);

    expect(steps.apply(1, submission("https://id.birch-mail.test/password", "", "birch-1")).username).toBe(
      "",
    );
  });
});
