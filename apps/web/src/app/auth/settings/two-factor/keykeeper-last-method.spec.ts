import { ErrorResponse } from "@bitwarden/common/models/response/error.response";

import { keykeeperLastMethodStays } from "./keykeeper-last-method";

describe("keykeeperLastMethodStays", () => {
  it("is the server's whole sentence when the last method stays, and nothing else is", () => {
    const words =
      "Harbor Print Co. requires two-step login, so this can't be turned off yet. Add a passkey or a security key first. New phone? Scan the code above with it.";
    expect(keykeeperLastMethodStays(new ErrorResponse({ message: words }, 400))).toBe(words);
    expect(
      keykeeperLastMethodStays(new ErrorResponse({ message: "Invalid password" }, 400)),
    ).toBeNull();
    expect(keykeeperLastMethodStays(new Error(words))).toBeNull();
  });
});
