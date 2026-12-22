// Keykeeper: holds personal sign-up's master password server hash and Strict
// choice in memory only for `/keykeeper/second-step`, set right before
// registration navigates there and cleared when the step ends or the page is
// left. Never holds the master password itself and is never written to storage
// (DESIGN.md, "Two-step login at sign-up (D47.2)").

import { Injectable } from "@angular/core";

import {
  KeykeeperSecondStepHandoff,
  KeykeeperSecondStepHandoffValue,
} from "@bitwarden/auth/angular";

export type { KeykeeperSecondStepHandoffValue };

@Injectable({ providedIn: "root" })
export class KeykeeperSecondStepHandoffService extends KeykeeperSecondStepHandoff {}
