import { mock } from "jest-mock-extended";
import { BehaviorSubject, firstValueFrom, of } from "rxjs";

import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
import { CipherType, FieldType } from "@bitwarden/common/vault/enums";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import { FieldView } from "@bitwarden/common/vault/models/view/field.view";

import { KeykeeperPickedIconsService } from "./picked-icons.service";

function item(
  id: string,
  type: CipherType,
  icon?: string,
  fieldType: FieldType = FieldType.Hidden,
) {
  const cipher = new CipherView();
  cipher.id = id;
  cipher.type = type;
  cipher.name = id;
  if (icon != null) {
    const field = new FieldView();
    field.name = "keykeeper.icon";
    field.value = icon;
    field.type = fieldType;
    cipher.fields = [field];
  }
  return cipher;
}

describe("KeykeeperPickedIconsService", () => {
  it("gives each login's picked icon by its id, for the account shown, and nothing else", async () => {
    const accountService = mock<AccountService>();
    const account$ = new BehaviorSubject<{ id: string } | null>({ id: "ana" });
    accountService.activeAccount$ = account$ as unknown as AccountService["activeAccount$"];
    const cipherService = mock<CipherService>();
    cipherService.cipherViews$.mockImplementation((userId) =>
      of(
        userId === ("ana" as typeof userId)
          ? [
              item("bank", CipherType.Login, '{"v":1,"symbol":"bank","tone":"emerald"}'),
              item("plain", CipherType.Login),
              item(
                "shown",
                CipherType.Login,
                '{"v":1,"symbol":"key","tone":"gold"}',
                FieldType.Text,
              ),
              item("note", CipherType.SecureNote, '{"v":1,"symbol":"bank","tone":"emerald"}'),
              item("odd", CipherType.Login, '{"v":7,"symbol":"bank","tone":"emerald"}'),
            ]
          : [],
      ),
    );
    const service = new KeykeeperPickedIconsService(accountService, cipherService);

    const icons = await firstValueFrom(service.icons$);
    expect([...icons.entries()]).toEqual([["bank", { symbol: "bank", tone: "emerald" }]]);

    // Signed out: none.
    account$.next(null);
    expect((await firstValueFrom(service.icons$)).size).toBe(0);
  });
});
