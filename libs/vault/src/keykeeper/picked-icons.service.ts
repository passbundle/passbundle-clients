import { Injectable } from "@angular/core";
import { distinctUntilChanged, map, Observable, of, shareReplay, switchMap } from "rxjs";

import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
import { PickedIcon, pickedIconOf } from "@bitwarden/common/vault/keykeeper/picked-icons";

/**
 * Keykeeper: each login's picked icon (picked-icons.ts; DESIGN.md, "Website
 * icons for a local vault, and icons people pick (D44)"), by its id, from the
 * account's decrypted items. Upstream's lists are built from list views,
 * which carry no custom fields, so a list's tile (item-tile.component.ts)
 * looks its login's icon up here; an item's own page has its fields. The
 * decrypted items are the ones the vault already keeps for search and Health.
 *
 * Provided by the web vault and the extension; the tile does without it
 * where it isn't, as in a test.
 */
@Injectable()
export class KeykeeperPickedIconsService {
  readonly icons$: Observable<ReadonlyMap<string, PickedIcon>>;

  constructor(accountService: AccountService, cipherService: CipherService) {
    this.icons$ = accountService.activeAccount$.pipe(
      map((account) => account?.id ?? null),
      distinctUntilChanged(),
      switchMap((userId) => (userId == null ? of([]) : cipherService.cipherViews$(userId))),
      map((views) => {
        const icons = new Map<string, PickedIcon>();
        for (const view of views ?? []) {
          const icon = pickedIconOf(view);
          if (icon != null && view.id) {
            icons.set(view.id, icon);
          }
        }
        return icons;
      }),
      shareReplay({ bufferSize: 1, refCount: true }),
    );
  }
}
