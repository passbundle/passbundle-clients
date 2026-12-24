// Keykeeper: what the email links' page tests share: the brand's words, a
// link's token, and the server's refusals as it sends them.

import { ActivatedRoute, convertToParamMap } from "@angular/router";

import { ErrorResponse } from "@bitwarden/common/models/response/error.response";

import * as brandMessages from "../../../../../../brand/messages.en.json";

type BrandEntry = { message: string; placeholders?: Record<string, { content: string }> };
const MESSAGES = brandMessages as unknown as Record<string, BrandEntry>;

export function translate(key: string, ...args: string[]): string {
  const entry = MESSAGES[key];
  if (!entry) {
    return key;
  }
  let text = entry.message;
  for (const [name, placeholder] of Object.entries(entry.placeholders ?? {})) {
    const index = Number(placeholder.content.replace("$", "")) - 1;
    text = text.replace(new RegExp(`\\$${name.toUpperCase()}\\$`, "g"), args[index] ?? "");
  }
  return text;
}

/** A link's token: 43 characters, base64url. */
export const LINK_TOKEN = "Zz9_Yy8-Xx7Ww6Vv5Uu4Tt3Ss2Rr1Qq0PpOoNnMmLlK";

/** The route a link opens, with its `t` (or none). */
export function linkRoute(t: string | null): ActivatedRoute {
  return {
    snapshot: { queryParamMap: convertToParamMap(t == null ? {} : { t }) },
  } as unknown as ActivatedRoute;
}

/** A plain refusal, as the server sends it. */
export function serverRefusal(message: string, status: number): ErrorResponse {
  return new ErrorResponse(
    {
      message,
      validationErrors: { "": [message] },
      errorModel: { message, object: "error" },
      error: "",
      error_description: "",
      exceptionMessage: null,
      exceptionStackTrace: null,
      innerExceptionMessage: null,
      object: "error",
    },
    status,
  );
}
