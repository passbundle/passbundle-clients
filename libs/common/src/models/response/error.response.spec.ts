import { ErrorResponse } from "./error.response";

// Keykeeper: the reason a server gives for turning down a new account at the
// first sign-up step (DESIGN.md, "New accounts on a closed server").
describe("ErrorResponse, a refused new account", () => {
  const body = (more: Record<string, unknown> = {}) => ({
    message: "This server isn't taking new accounts.",
    validationErrors: { "": ["This server isn't taking new accounts."] },
    object: "error",
    ...more,
  });

  it.each(["closed", "address"] as const)("reads the server's reason %p", (reason) => {
    const error = new ErrorResponse(body({ keykeeperNewAccounts: reason }), 400);

    expect(error.keykeeperNewAccounts).toBe(reason);
    expect(error.message).toBe("This server isn't taking new accounts.");
    expect(error.statusCode).toBe(400);
  });

  it("reads it however the server spells the first letter", () => {
    expect(new ErrorResponse({ KeykeeperNewAccounts: "address" }, 400).keykeeperNewAccounts).toBe(
      "address",
    );
  });

  it("has none from a server that doesn't say", () => {
    const error = new ErrorResponse(body(), 400);

    expect(error.keykeeperNewAccounts).toBeUndefined();
    expect(error.message).toBe("This server isn't taking new accounts.");
  });

  it.each([["later"], [true], [1], [null], [{ closed: true }]])(
    "has none for a reason it doesn't know (%p)",
    (reason) => {
      expect(
        new ErrorResponse(body({ keykeeperNewAccounts: reason }), 400).keykeeperNewAccounts,
      ).toBeUndefined();
    },
  );

  it("has none when there's no answer to read", () => {
    expect(new ErrorResponse(null, 500).keykeeperNewAccounts).toBeUndefined();
    expect(new ErrorResponse("Bad Gateway", 502).keykeeperNewAccounts).toBeUndefined();
  });
});

// Keykeeper: account recovery's answers on the token endpoint (DESIGN.md,
// "The recovery code (D47.1)", "Using it").
describe("ErrorResponse, account recovery", () => {
  const plainRefusal = (message: string) => ({
    message,
    validationErrors: { "": [message] },
    errorModel: { message, object: "error" },
    error: "",
    error_description: "",
    object: "error",
  });

  it("keeps a 429's own sentence", () => {
    const error = new ErrorResponse(
      plainRefusal("Too many wrong second steps. Try again tomorrow."),
      429,
      true,
    );

    expect(error.message).toBe("Too many wrong second steps. Try again tomorrow.");
    expect(error.getSingleMessage()).toBe("Too many wrong second steps. Try again tomorrow.");
  });

  it("says upstream's sentence for a 429 that gave none", () => {
    expect(new ErrorResponse(null, 429, true).message).toBe(
      "Rate limit exceeded. Try again later.",
    );
    expect(new ErrorResponse({ message: "  " }, 429).message).toBe(
      "Rate limit exceeded. Try again later.",
    );
  });

  it("keeps a step's KeykeeperRecovery and its sentence", () => {
    const recovery = {
      id: "6f1c",
      token: "Qm9vYmFyYmF6cXV4cXV1eHF1dXhxdXV4cXV1eHF1dXg",
      kind: "code",
      stage: "email",
      emailTo: "an**@example.test",
    };
    const error = new ErrorResponse(
      {
        error: "invalid_grant",
        error_description: "Enter the code we sent to your email.",
        ErrorModel: { Message: "Enter the code we sent to your email.", Object: "error" },
        KeykeeperRecovery: recovery,
      },
      400,
      true,
    );

    expect(error.keykeeperRecovery).toEqual(recovery);
    expect(error.message).toBe("Enter the code we sent to your email.");
  });

  it("reads the sentence from error_description when that's all there is", () => {
    const error = new ErrorResponse(
      { error: "invalid_grant", error_description: "device_identifier isn't one" },
      400,
      true,
    );

    expect(error.message).toBe("device_identifier isn't one");
  });

  it("has no KeykeeperRecovery on an ordinary refusal", () => {
    expect(
      new ErrorResponse(plainRefusal("That recovery code isn't right."), 400, true)
        .keykeeperRecovery,
    ).toBeUndefined();
  });
});
