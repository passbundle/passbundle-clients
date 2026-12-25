// Keykeeper: a login the file has no name for takes its website's name, such as
// "example.com", as a browser's save prompt would name it. Importers give those
// "--" (base-importer.ts, cleanupCipher), so a list of them told nobody which
// was which. Every format comes through here, after the check that the file was
// read right, which looks for "--" itself.

import { Utils } from "@bitwarden/common/platform/misc/utils";
import { CipherType } from "@bitwarden/common/vault/enums";

import { ImportResult } from "../../models/import-result";

const NO_NAME = "--";

export function nameLogins(result: ImportResult): void {
  for (const cipher of result.ciphers) {
    if (cipher.type !== CipherType.Login) {
      continue;
    }
    if (!Utils.isNullOrWhitespace(cipher.name) && cipher.name.trim() !== NO_NAME) {
      continue;
    }
    for (const { uri } of cipher.login?.uris ?? []) {
      const host = Utils.getHostname(uri ?? "");
      if (!Utils.isNullOrWhitespace(host)) {
        cipher.name = host.replace(/^www\./, "");
        break;
      }
    }
  }
}
