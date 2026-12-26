import { Injectable, inject } from "@angular/core";
import { Router } from "@angular/router";

import { KEYKEEPER_TWO_STEP_SETUP } from "@bitwarden/auth/angular";
import { DialogService } from "@bitwarden/components";

/**
 * Keykeeper: takes the open web vault to setting up two-step login, when a
 * rule came to require it of someone who has none and the server holds the
 * session back to that (DESIGN.md, "Straight to set-up"). A window that's
 * open, an item being edited, say, stays with what was typed in it: saving is
 * refused with the reason, and set-up comes once it's closed.
 */
@Injectable({ providedIn: "root" })
export class KeykeeperStraightToSetUp {
  private readonly router = inject(Router);
  private readonly dialogService = inject(DialogService);
  private going: Promise<void> | null = null;

  /** Goes there, once, however many answers say so meanwhile. */
  go(): Promise<void> {
    this.going ??= this.toSetUp().finally(() => (this.going = null));
    return this.going;
  }

  private async toSetUp() {
    if (this.router.url.startsWith("/two-step-setup")) {
      return;
    }
    await this.dialogService.keykeeperUntilNoneOpen();
    // One a sign-in left here halfway is over: this session is signed in.
    sessionStorage.removeItem(KEYKEEPER_TWO_STEP_SETUP);
    await this.router.navigate(["/two-step-setup"]);
  }
}
