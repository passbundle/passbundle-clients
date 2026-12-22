// Keykeeper: what the account recovery pages' specs share: our English
// strings (brand/messages.en.json) through a stand-in I18nService, and the
// server's answers.

import { mock, MockProxy } from "jest-mock-extended";

import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";

import * as brandMessages from "../../../../../brand/messages.en.json";

type BrandMessageEntry = {
  message: string;
  placeholders?: Record<string, { content: string }>;
};
const MESSAGES = brandMessages as unknown as Record<string, BrandMessageEntry>;

/** A brand string with its placeholders filled, or the key for upstream's own. */
export function translate(key: string, ...args: unknown[]): string {
  const entry = MESSAGES[key];
  if (!entry) {
    return key;
  }
  let text = entry.message;
  for (const [name, placeholder] of Object.entries(entry.placeholders ?? {})) {
    const index = Number(placeholder.content.replace("$", "")) - 1;
    text = text.replace(new RegExp(`\\$${name.toUpperCase()}\\$`, "g"), String(args[index] ?? ""));
  }
  return text;
}

/** An I18nService that speaks our strings, in US English. */
export function brandI18n(): MockProxy<I18nService> {
  const i18n = mock<I18nService>();
  i18n.t.mockImplementation((key: string, ...args: unknown[]) => translate(key, ...args));
  (i18n as { translationLocale: string }).translationLocale = "en-US";
  return i18n;
}

export const RECOVERY_ID = "6f1c2a9e-1b2c-4d5e-8f90-1234567890ab";
export const RECOVERY_TOKEN = "Qm9vYmFyYmF6cXV4cXV1eHF1dXhxdXV4cXV1eHF1dXg";
