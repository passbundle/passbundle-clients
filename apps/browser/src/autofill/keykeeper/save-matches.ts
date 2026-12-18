// Keykeeper: which saved logins a save or update prompt is about (DESIGN.md,
// "Saving").
//
// - A change of password on a page that doesn't say whose (a change-password
//   form, no username field) names the account by the current password typed
//   into it. Upstream offered every login for the site, and on a site with
//   two accounts the person had to pick, and could pick the wrong one.
// - A login is never saved twice for the same site and username. Upstream
//   looks for the login among the ones the person's match settings give the
//   page, so a login set to match its host only (or a starting address, or
//   exactly) wasn't found from another page of the same site, and the prompt
//   offered to save it again. Here every login with that username and a
//   website on the same base domain counts, unless that website is set never
//   to match.

import { UriMatchStrategy } from "@bitwarden/common/models/domain/domain-service";
import { Utils } from "@bitwarden/common/platform/misc/utils";
import { CipherType } from "@bitwarden/common/vault/enums";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import { LoginUriView } from "@bitwarden/common/vault/models/view/login-uri.view";

/**
 * The logins a change of password is for: those whose password is the current
 * one typed, when there's a current and a new password and some match. All of
 * them otherwise, as upstream has it.
 */
export function byCurrentPassword(
  logins: CipherView[],
  current: string | null,
  next: string | null,
): CipherView[] {
  if (!current || !next || logins.length < 2) {
    return logins;
  }
  const matching = logins.filter((login) => login.login?.password === current);
  return matching.length > 0 ? matching : logins;
}

/**
 * The logins already saved for a site (its base domain) and username, by any
 * of their websites but those set never to match, whatever the person's match
 * settings say about the page. Not deleted ones.
 */
export function sameSiteLogins(all: CipherView[], domain: string, username: string): CipherView[] {
  const wanted = username.toLowerCase();
  if (!wanted || !domain) {
    return [];
  }
  const onSite = (uri: LoginUriView) =>
    uri.match !== UriMatchStrategy.Never && !!uri.uri && Utils.getDomain(uri.uri) === domain;
  return all.filter(
    (cipher) =>
      cipher.type === CipherType.Login &&
      cipher.deletedDate == null &&
      cipher.login?.username?.toLowerCase() === wanted &&
      (cipher.login?.uris ?? []).some(onSite),
  );
}
