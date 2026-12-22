// Keykeeper: which web pages the extension answers. A content script runs in
// every page and passes some of the page's messages on, so a web page reaches
// the background through it. Only the web vault's own pages, by their exact
// origin and in a tab's top frame, get an answer or open anything; any other
// page learns nothing, whether the extension is installed, locked, unlocked,
// or signed out (DESIGN.md, "What a web page learns from the extension").

import { firstValueFrom } from "rxjs";

import { EnvironmentService } from "@bitwarden/common/platform/abstractions/environment.service";

/** The origin of an address, or null when it has none (an opaque origin, or no address). */
export function originOf(url: string | null | undefined): string | null {
  if (typeof url !== "string" || url === "") {
    return null;
  }
  try {
    const origin = new URL(url).origin;
    return origin === "null" ? null : origin;
  } catch {
    return null;
  }
}

/**
 * The address of the page a message came from, as the browser reports it, when it's the top
 * frame of a web page in a tab: never an extension page, and never a frame inside a page.
 */
export function topPageOf(sender: chrome.runtime.MessageSender | null | undefined): string | null {
  if (
    sender == null ||
    sender.id !== chrome.runtime.id ||
    sender.tab?.id == null ||
    sender.frameId !== 0 ||
    typeof sender.url !== "string" ||
    sender.url.startsWith(chrome.runtime.getURL(""))
  ) {
    return null;
  }
  return sender.url;
}

/**
 * Whether a message came from the top frame of a page at exactly this web vault's origin: the
 * same scheme, host, and port. A host name alone isn't enough: a page on another port or over
 * http at the same host is someone else's.
 */
export function fromWebVaultPage(
  sender: chrome.runtime.MessageSender | null | undefined,
  webVaultUrl: string | null | undefined,
): boolean {
  const vault = originOf(webVaultUrl);
  const page = originOf(topPageOf(sender));
  return vault != null && page === vault;
}

/**
 * Whether an origin is exactly that of the web vault of the server being signed into, for a
 * sign-in result a page posts (Duo's, say). A host name alone isn't enough, and upstream's
 * region hosts aren't ours.
 */
export async function isSignInWebVaultOrigin(
  environmentService: EnvironmentService,
  origin: string | null | undefined,
): Promise<boolean> {
  const environment = await firstValueFrom(environmentService.environment$);
  const vault = originOf(environment.getWebVaultUrl());
  return vault != null && originOf(origin) === vault;
}
