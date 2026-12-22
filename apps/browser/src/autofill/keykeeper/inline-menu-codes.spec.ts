import { CipherRepromptType, CipherType } from "@bitwarden/common/vault/enums";

import { InlineMenuCipherData } from "../background/abstractions/overlay.background";

import { codePeriod, onlyCodesChanged, shownCode } from "./inline-menu-codes";

const item = (id: string, totp?: string, more: Partial<InlineMenuCipherData> = {}) =>
  ({
    id,
    name: `Login ${id}`,
    type: CipherType.Login,
    reprompt: CipherRepromptType.None,
    favorite: false,
    icon: { imageEnabled: false, image: "", fallbackImage: "", icon: "bwi-globe" },
    login: { username: "alice", totp, totpField: true, totpCodeTimeInterval: 30, passkey: null },
    ...more,
  }) as InlineMenuCipherData;

describe("codePeriod", () => {
  it("changes when the next code's 30 seconds begin, not half a second before", () => {
    const boundary = 1_800_000_000_000;
    expect(codePeriod(boundary - 400, 30)).toBe(codePeriod(boundary - 29_000, 30));
    expect(codePeriod(boundary, 30)).toBe(codePeriod(boundary - 400, 30) + 1);
  });
});

describe("shownCode", () => {
  it("shows a code in two halves, and six dots for an item that asks for the master password", () => {
    expect(shownCode("123456", false)).toBe("123 456");
    expect(shownCode("123456", true)).toBe("●●●●●●");
  });
});

describe("onlyCodesChanged", () => {
  it("is true when only the codes changed", () => {
    expect(
      onlyCodesChanged([item("a", "123456"), item("b")], [item("a", "654321"), item("b")]),
    ).toBe(true);
  });

  it("is false when anything else changed, or nothing is shown", () => {
    const shown = [item("a", "123456")];
    for (const sent of [
      [item("a", "654321", { name: "Renamed" })],
      [item("b", "654321")],
      [item("a", "654321"), item("b", "111111")],
      [item("a")],
      [item("a", "654321", { reprompt: CipherRepromptType.Password })],
      [],
    ]) {
      expect(onlyCodesChanged(shown, sent)).toBe(false);
    }
    expect(onlyCodesChanged([], [])).toBe(false);
    expect(onlyCodesChanged([item("a")], [item("a", "123456")])).toBe(false);
  });
});
