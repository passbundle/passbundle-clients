import { CipherType } from "../enums/cipher-type";
import { FieldType } from "../enums/field-type.enum";

import { FOLDER_TONES, folderIcon } from "./folder-looks";
import { KEYKEEPER_GLYPHS } from "./glyphs";
import {
  MOST_PICKED_PNG,
  parsePickedIcon,
  PICKED_ICON_FIELD_NAME,
  pickedIconOf,
  pickedIconText,
  pickedPictureSource,
  pickedPngFits,
  pickedSymbolLook,
} from "./picked-icons";

/** A 1 by 1 PNG, as the apps' core draws one. */
const ONE_PIXEL =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

/** A PNG's signature and header saying `w` by `h`, padded to `length` bytes, in base64. */
function png(w: number, h: number, length = 64): string {
  const bytes = new Uint8Array(Math.max(length, 33));
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, w);
  view.setUint32(20, h);
  return btoa(String.fromCharCode(...bytes));
}

const login = (fields: { name: string; value: string; type: FieldType }[]) => ({
  type: CipherType.Login,
  fields,
});

describe("picked icons", () => {
  it("reads a symbol and a picture, and writes each in exactly one form", () => {
    const symbol = parsePickedIcon(
      '{ "tone": "emerald", "symbol": "bank", "v": 1, "later": true }',
    );
    expect(symbol).toEqual({ symbol: "bank", tone: "emerald" });
    expect(pickedIconText(symbol!)).toBe('{"v":1,"symbol":"bank","tone":"emerald"}');

    const picture = parsePickedIcon(JSON.stringify({ png: ONE_PIXEL, v: 1 }));
    expect(picture).toEqual({ png: ONE_PIXEL });
    expect(pickedIconText(picture!)).toBe(`{"v":1,"png":"${ONE_PIXEL}"}`);
    expect(pickedPictureSource({ png: ONE_PIXEL })).toBe(`data:image/png;base64,${ONE_PIXEL}`);
  });

  it("takes nothing else as one", () => {
    for (const text of [
      null,
      undefined,
      "",
      "bank",
      "[]",
      "{}",
      '{"symbol":"bank","tone":"emerald"}',
      '{"v":2,"symbol":"bank","tone":"emerald"}',
      '{"v":"1","symbol":"bank","tone":"emerald"}',
      '{"v":1,"symbol":"Bank","tone":"emerald"}',
      '{"v":1,"symbol":"<svg>","tone":"emerald"}',
      '{"v":1,"symbol":"bank"}',
      '{"v":1,"png":"not base64!"}',
      '{"v":1,"png":"R0lGODlhAQABAAAAACw="}',
      '{"v":1,"png":"javascript:alert(1)"}',
    ]) {
      expect(parsePickedIcon(text)).toBeUndefined();
    }
  });

  it("draws only a small PNG: its bytes and its sides", () => {
    expect(pickedPngFits(ONE_PIXEL)).toBe(true);
    expect(pickedPngFits(png(64, 64, MOST_PICKED_PNG))).toBe(true);
    expect(pickedPngFits(png(64, 64, MOST_PICKED_PNG + 1))).toBe(false);
    expect(pickedPngFits(png(65, 64))).toBe(false);
    expect(pickedPngFits(png(64, 0))).toBe(false);
    expect(pickedPngFits(png(4096, 4096))).toBe(false);
    expect(parsePickedIcon(JSON.stringify({ v: 1, png: png(65, 64) }))).toBeUndefined();
  });

  it("is a login's, in its first hidden field by that name", () => {
    const symbol = '{"v":1,"symbol":"bank","tone":"emerald"}';
    expect(
      pickedIconOf(
        login([{ name: PICKED_ICON_FIELD_NAME, value: symbol, type: FieldType.Hidden }]),
      ),
    ).toEqual({ symbol: "bank", tone: "emerald" });
    // Not a hidden field, not a login, or not one at all.
    expect(
      pickedIconOf(login([{ name: PICKED_ICON_FIELD_NAME, value: symbol, type: FieldType.Text }])),
    ).toBeUndefined();
    expect(
      pickedIconOf({
        type: CipherType.SecureNote,
        fields: [{ name: PICKED_ICON_FIELD_NAME, value: symbol, type: FieldType.Hidden }],
      }),
    ).toBeUndefined();
    expect(pickedIconOf(login([]))).toBeUndefined();
    expect(pickedIconOf({ type: CipherType.Login })).toBeUndefined();
    expect(pickedIconOf(null)).toBeUndefined();
  });

  it("draws a symbol as the folder icon's glyph in its tone, and one it doesn't know plainly", () => {
    const emerald = FOLDER_TONES.find((t) => t.id === "emerald")!;
    expect(pickedSymbolLook({ symbol: "bank", tone: "emerald" })).toEqual({
      light: emerald.light,
      dark: emerald.dark,
      glyph: folderIcon("bank")!.glyph,
    });
    const onyx = FOLDER_TONES.find((t) => t.id === "onyx")!;
    expect(pickedSymbolLook({ symbol: "rocket", tone: "ultraviolet" })).toEqual({
      light: onyx.light,
      dark: onyx.dark,
      glyph: KEYKEEPER_GLYPHS.key,
    });
  });
});
