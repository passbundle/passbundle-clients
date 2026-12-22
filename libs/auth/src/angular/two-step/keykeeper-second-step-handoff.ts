// Keykeeper: in-memory handoff from personal sign-up (RegistrationFinishComponent)
// to the "Add a second step" page. Holds only the master password's server hash
// and whether Strict was chosen, never the master password itself, and never
// writes to storage (DESIGN.md, "Two-step login at sign-up (D47.2)").

import { Injectable } from "@angular/core";

import { UserId } from "@bitwarden/common/types/guid";

export type KeykeeperSecondStepHandoffValue = {
  userId?: UserId;
  masterPasswordHash: string | null;
  strict: boolean;
};

@Injectable({ providedIn: "root" })
export class KeykeeperSecondStepHandoff {
  private value: KeykeeperSecondStepHandoffValue | null = null;

  set(value: KeykeeperSecondStepHandoffValue): void {
    this.value = {
      userId: value.userId,
      masterPasswordHash: value.masterPasswordHash,
      strict: value.strict === true,
    };
  }

  get(): KeykeeperSecondStepHandoffValue | null {
    return this.value ? { ...this.value } : null;
  }

  clear(): void {
    this.value = null;
  }
}
