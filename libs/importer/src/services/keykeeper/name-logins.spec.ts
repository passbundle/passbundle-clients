import { CipherType } from "@bitwarden/common/vault/enums";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import { LoginUriView } from "@bitwarden/common/vault/models/view/login-uri.view";
import { LoginView } from "@bitwarden/common/vault/models/view/login.view";

import { ChromeCsvImporter } from "../../importers";
import { ImportResult } from "../../models/import-result";

import { nameLogins } from "./name-logins";

function login(name: string, ...uris: string[]): CipherView {
  const cipher = new CipherView();
  cipher.type = CipherType.Login;
  cipher.name = name;
  cipher.login = new LoginView();
  cipher.login.uris = uris.map((uri) => Object.assign(new LoginUriView(), { uri }));
  return cipher;
}

function named(...ciphers: CipherView[]): string[] {
  const result = new ImportResult();
  result.ciphers = ciphers;
  nameLogins(result);
  return result.ciphers.map((c) => c.name);
}

describe("nameLogins", () => {
  it("names a login after its website when the file has no name for it", () => {
    expect(
      named(
        login("--", "https://www.example.com/login?next=/"),
        login("", "https://mail.example.org"),
        login("--", "not a website", "http://second.example.net:8443/"),
      ),
    ).toEqual(["example.com", "mail.example.org", "second.example.net"]);
  });

  it("leaves a name the file has", () => {
    expect(named(login("The bank", "https://bank.example"))).toEqual(["The bank"]);
  });

  it("leaves one with no website, and anything that isn't a login", () => {
    const note = new CipherView();
    note.type = CipherType.SecureNote;
    note.name = "--";
    expect(named(login("--"), note)).toEqual(["--", "--"]);
  });

  it("names a Chrome export's nameless rows", async () => {
    const result = await new ChromeCsvImporter().parse(
      "name,url,username,password,note\n,https://www.shop.example/account,maria,hunter2,\n",
    );
    expect(result.ciphers[0].name).toBe("--");
    nameLogins(result);
    expect(result.ciphers[0].name).toBe("shop.example");
  });
});
