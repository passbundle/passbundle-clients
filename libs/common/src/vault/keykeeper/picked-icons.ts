// Keykeeper: an icon a person picks for a login (DESIGN.md, "Website icons
// for a local vault, and icons people pick (D44)", in the keykeeper repo).
// The apps let them pick one of the folder icons' symbols in one of their
// tones (folder-looks.ts), or a picture of their own, which the apps' core
// draws again as a small PNG. It's kept in the login itself, in a hidden
// custom field named "keykeeper.icon", encrypted like every other field, so
// it syncs to every device and goes through exports; the web vault and the
// extension show it in place of the website's icon or letter, and keep it
// through their edits as they keep every Keykeeper field.
//
// What the field holds is JSON, in exactly one of two forms:
//
//   {"v":1,"symbol":"bank","tone":"emerald"}
//   {"v":1,"png":"iVBORw0KGgo..."}
//
// The PNG is at most 2,700 bytes and 64 pixels a side, so the field's
// encrypted value stays under the server's limit of 5,000 characters. A
// reader takes `v` 1 and ignores members it doesn't know; anything else isn't
// a picked icon, and the field stays as it is.

import { CipherType } from "../enums/cipher-type";
import { FieldType } from "../enums/field-type.enum";

import type { KeykeeperCategoryLook } from "./categories";
import { FOLDER_TONES, folderIcon, folderTone } from "./folder-looks";
import { KEYKEEPER_GLYPHS } from "./glyphs";

/** The custom field a login's picked icon is kept in. */
export const PICKED_ICON_FIELD_NAME = "keykeeper.icon";

/** The most bytes a picked PNG may be (the apps' core/src/picked_icon.rs, `MOST_PNG`). */
export const MOST_PICKED_PNG = 2700;

/** The most pixels a side of a picked PNG may be. */
export const MOST_PICKED_SIDE = 64;

export type PickedIcon = { symbol: string; tone: string } | { png: string };

/** Short, plain names only, as a folder's look has them. */
const NAME = /^[a-z][a-z0-9-]{0,31}$/;

/** Standard base64, with its padding. */
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function decodeBase64(text: string): Uint8Array | undefined {
  if (!BASE64.test(text)) {
    return undefined;
  }
  try {
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return undefined;
  }
}

/**
 * Whether a PNG, in base64, is one a picked icon may hold: at most
 * `MOST_PICKED_PNG` bytes, a PNG's signature, and a header that says 1 to
 * `MOST_PICKED_SIDE` pixels a side. Nothing else is ever drawn.
 */
export function pickedPngFits(base64: string): boolean {
  // Decoding nothing larger than the most a PNG may be.
  if (base64.length > Math.ceil(MOST_PICKED_PNG / 3) * 4) {
    return false;
  }
  const bytes = decodeBase64(base64);
  if (bytes == null || bytes.length > MOST_PICKED_PNG || bytes.length < 24) {
    return false;
  }
  if (PNG_SIGNATURE.some((b, i) => bytes[i] !== b)) {
    return false;
  }
  if (String.fromCharCode(...bytes.slice(12, 16)) !== "IHDR") {
    return false;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const [width, height] = [view.getUint32(16), view.getUint32(20)];
  return width >= 1 && width <= MOST_PICKED_SIDE && height >= 1 && height <= MOST_PICKED_SIDE;
}

/** A field's value read as a picked icon, or undefined for anything that isn't one. */
export function parsePickedIcon(text: string | null | undefined): PickedIcon | undefined {
  if (!text) {
    return undefined;
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (value == null || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const given = value as Record<string, unknown>;
  if (given.v !== 1) {
    return undefined;
  }
  if (typeof given.symbol === "string" && typeof given.tone === "string") {
    return NAME.test(given.symbol) && NAME.test(given.tone)
      ? { symbol: given.symbol, tone: given.tone }
      : undefined;
  }
  if (typeof given.png === "string" && pickedPngFits(given.png)) {
    return { png: given.png };
  }
  return undefined;
}

/** What the field holds: always in exactly this form. */
export function pickedIconText(icon: PickedIcon): string {
  return "png" in icon
    ? JSON.stringify({ v: 1, png: icon.png })
    : JSON.stringify({ v: 1, symbol: icon.symbol, tone: icon.tone });
}

type CipherWithFields = {
  type?: CipherType | null;
  fields?: { name?: string | null; value?: string | null; type?: FieldType | null }[] | null;
};

/**
 * A login's picked icon: its first field by that name, when it's hidden and
 * one of the two forms. Undefined for anything else, and for any item that
 * isn't a login.
 */
export function pickedIconOf(cipher: CipherWithFields | null | undefined): PickedIcon | undefined {
  if (cipher?.type !== CipherType.Login) {
    return undefined;
  }
  const field = (cipher.fields ?? []).find((f) => f.name === PICKED_ICON_FIELD_NAME);
  if (field == null || field.type !== FieldType.Hidden) {
    return undefined;
  }
  return parsePickedIcon(field.value);
}

/**
 * A picked symbol's flat tile: the folder icon's glyph (the key's, for one
 * this version doesn't know) in its tone (gray, for one it doesn't know).
 */
export function pickedSymbolLook(icon: { symbol: string; tone: string }): KeykeeperCategoryLook {
  const tone =
    folderTone(icon.tone) ?? FOLDER_TONES.find((t) => t.id === "onyx") ?? FOLDER_TONES[0];
  return {
    light: tone.light,
    dark: tone.dark,
    glyph: folderIcon(icon.symbol)?.glyph ?? KEYKEEPER_GLYPHS.key,
  };
}

/** A picked picture as an address an `<img>` shows, with nothing fetched. */
export function pickedPictureSource(icon: { png: string }): string {
  return `data:image/png;base64,${icon.png}`;
}
