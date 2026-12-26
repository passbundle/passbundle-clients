import { Injectable, inject } from "@angular/core";

import { ApiService } from "@bitwarden/common/abstractions/api.service";

/** What the reminder says, in the web vault and the extension alike. */
export const WAY_BACK_REMINDER = {
  nobody: "If you forget your master password, nobody can reset it for you.",
  onlyOwner: (name: string) =>
    `You're the only owner of ${name}, and its account recovery covers everyone but you.`,
  /** Beside "Add a second owner". */
  adminCant: "An admin can't reset an owner's master password.",
  make: "Make a recovery code",
  addOwner: "Add a second owner",
  noThanks: "No thanks",
} as const;

/** What gets the signed-in person back in without their master password. */
export type WayBack = {
  /** Whether nothing does, or will once an organization lets them in. */
  none: boolean;
  /** Whether to remind them: none, and they haven't said No thanks. */
  remind: boolean;
  /** Whether an organization's owners or admins can reset their master password today. */
  byOrganization: boolean;
  /** The organization that can once it has let them in, by name. */
  waitingFor: string | null;
  /** The businesses whose account recovery covers everyone but them, as their only owner. */
  onlyOwnerOf: { id: string; name: string }[];
};

/**
 * Keykeeper: asks the server whether the person has a way back in (DESIGN.md,
 * "Nobody signs up without a way back in, or being told"). Null when it can't
 * be asked, and then nothing is said.
 */
@Injectable({ providedIn: "root" })
export class KeykeeperWayBackService {
  private readonly api = inject(ApiService);

  async load(): Promise<WayBack | null> {
    try {
      const said = await this.api.send("GET", "/keykeeper/way-back", null, true, true);
      if (said?.known !== true) {
        return null;
      }
      return {
        none: said.none === true,
        remind: said.remind === true,
        byOrganization: Array.isArray(said.ways) && said.ways.includes("organization"),
        waitingFor: typeof said.waitingFor === "string" ? said.waitingFor : null,
        onlyOwnerOf: Array.isArray(said.onlyOwnerOf) ? said.onlyOwnerOf : [],
      };
    } catch {
      return null;
    }
  }

  /** "No thanks", on every device. */
  async noThanks(): Promise<void> {
    await this.api.send("POST", "/keykeeper/way-back/dismiss", null, true, true);
  }
}
