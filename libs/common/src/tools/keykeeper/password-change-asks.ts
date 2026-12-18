// Keykeeper: what a site's own public help says its password change asks for
// besides the password (docs/password-change-recipes.md in the meta repo,
// "The 20 sites"), so "Change several" can say before it starts which logins
// probably need the person (DESIGN.md, "Change several"). Only what the docs
// say: a site not listed is unknown, not easy.

/** A code sent by text, email, or another step the person takes; or a link in an email. */
export type SiteAsk = "code" | "emailLink";

/** By domain; an entry covers its subdomains. From the vendors' public help, December 2026. */
export const SITE_PASSWORD_CHANGE_ASKS: Readonly<Record<string, SiteAsk>> = {
  // The change goes through a link the site emails.
  "dropbox.com": "emailLink",
  "slack.com": "emailLink",
  // A code by email or text, or a step-up check the site may ask for.
  "facebook.com": "code",
  "intuit.com": "code",
  "squarespace.com": "code",
  "stripe.com": "code",
};

/** What a site's help says its password change asks for, by its host or a parent domain's. */
export function siteAsks(
  host: string | null | undefined,
  table: Readonly<Record<string, SiteAsk>> = SITE_PASSWORD_CHANGE_ASKS,
): SiteAsk | null {
  const labels = (host ?? "").toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "").split(".");
  for (let i = 0; i < labels.length - 1; i++) {
    const domain = labels.slice(i).join(".");
    if (Object.prototype.hasOwnProperty.call(table, domain)) {
      return table[domain];
    }
  }
  return null;
}

/**
 * Whether a login's change will likely go through on its own, probably needs
 * the person, or can't be told: on its own with an authenticator key (a code
 * it can enter), unless its site changes passwords only through an email;
 * needs the person where the site sends a code and there's no key, or sends
 * a link; otherwise unknown.
 */
export function changeOutlook(
  host: string | null | undefined,
  hasAuthenticatorKey: boolean,
): "onItsOwn" | "needsYou" | "unknown" {
  const asks = siteAsks(host);
  if (asks === "emailLink" || (asks === "code" && !hasAuthenticatorKey)) {
    return "needsYou";
  }
  return hasAuthenticatorKey ? "onItsOwn" : "unknown";
}
