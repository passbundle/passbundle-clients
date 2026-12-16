// Keykeeper: the roots the extension trusts for PassBundle's own site rules
// feed (DESIGN.md in the meta repo, "Fill rules for everyone", "Shipping: a
// signed feed", and "Quantum-safe encryption", "Signatures"): composite
// ML-DSA-87 and ECDSA P-384 public keys (RFC 10073), in standard base64, the
// current one and the next, for rotation. A root signs only signing keys,
// each with its start and end; a feed names the signing key that signed it
// and the root's signature over it (site-rules-signature.ts).
//
// EMPTY ON PURPOSE. The owner makes the root offline (the meta repo's
// tools/release-signing/make-key.sh site-rules-root; docs/cli.md, "Making
// the signing keys"). Until the owner adds its public key here, every build,
// a release included, takes no PassBundle feed: a server set to
// SITE_RULES_FEED=passbundle mirrors it, and the extension refuses it for
// want of a root.
//
// An operator's own feed (SITE_RULES_FEED=<url> with SITE_RULES_FEED_KEY)
// doesn't use this list: the extension learns that key from its own server,
// and those rules get site fixes' treatment (site-rules.ts).
//
// Never put a test key here, the test vectors' (docs/vectors/signed-releases-v2.json)
// above all: tests hand their root to KeykeeperSiteRules themselves, and no
// build setting adds one.
export const PASSBUNDLE_SITE_RULES_KEYS: readonly string[] = Object.freeze([]);
