// Keykeeper: the KDF settings a new account is made with (DESIGN.md, "Password
// KDFs"): Argon2id at 64 MiB, 6 passes, 4 lanes, as our apps make an account
// and as they write a local vault. Upstream makes new accounts with PBKDF2 at
// 600,000 iterations (DEFAULT_KDF_CONFIG), and its own Argon2id default has
// half the memory. Only a new account takes these: an account that already
// exists keeps its own settings, which come from the server.
// eslint-disable-next-line no-restricted-imports
import { Argon2KdfConfig } from "@bitwarden/legacy-crypto";

export const NEW_ACCOUNT_KDF_CONFIG = new Argon2KdfConfig(6, 32, 4);
