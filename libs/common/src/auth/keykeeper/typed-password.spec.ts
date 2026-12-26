import {
  KEYKEEPER_TYPED_PASSWORD_MS,
  keykeeperForgetTypedPassword,
  keykeeperPasswordTyped,
  keykeeperRecentlyTypedPassword,
} from "./typed-password";

const NORA = "nora@example.test";

describe("a master password typed in this page", () => {
  beforeEach(() => jest.useFakeTimers({ now: 1_000_000 }));

  afterEach(() => {
    keykeeperForgetTypedPassword();
    jest.useRealTimers();
  });

  it("counts for 10 minutes, then is forgotten", () => {
    keykeeperPasswordTyped(NORA, "the hash");
    jest.advanceTimersByTime(KEYKEEPER_TYPED_PASSWORD_MS - 1);
    expect(keykeeperRecentlyTypedPassword(" Nora@Example.test")).toBe("the hash");
    jest.advanceTimersByTime(1);
    expect(keykeeperRecentlyTypedPassword(NORA)).toBeNull();
  });

  it("is forgotten though its timer never ran, as on a computer that slept", () => {
    keykeeperPasswordTyped(NORA, "the hash");
    jest.setSystemTime(1_000_000 + KEYKEEPER_TYPED_PASSWORD_MS);
    expect(keykeeperRecentlyTypedPassword(NORA)).toBeNull();
  });

  it("never counts from a clock that went back", () => {
    keykeeperPasswordTyped(NORA, "the hash");
    jest.setSystemTime(999_999);
    expect(keykeeperRecentlyTypedPassword(NORA)).toBeNull();
  });

  it("counts only for the account it was typed for", () => {
    keykeeperPasswordTyped(NORA, "the hash");
    expect(keykeeperRecentlyTypedPassword("ana@example.test")).toBeNull();
  });
});
