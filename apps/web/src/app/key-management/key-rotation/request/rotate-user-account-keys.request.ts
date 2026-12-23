import type { KeykeeperKeyChangeRecoveryData } from "../../../keykeeper/key-change/key-change-recovery.service";

import { AccountKeysRequest } from "./account-keys.request";
import { UnlockDataRequest } from "./unlock-data.request";
import { UserDataRequest as AccountDataRequest } from "./userdata.request";

export class RotateUserAccountKeysRequest {
  constructor(
    accountUnlockData: UnlockDataRequest,
    accountKeys: AccountKeysRequest,
    accountData: AccountDataRequest,
    oldMasterKeyAuthenticationHash: string,
  ) {
    this.accountUnlockData = accountUnlockData;
    this.accountKeys = accountKeys;
    this.accountData = accountData;
    this.oldMasterKeyAuthenticationHash = oldMasterKeyAuthenticationHash;
  }

  // Authentication for the request
  oldMasterKeyAuthenticationHash: string;

  // All methods to get to the userkey
  accountUnlockData: UnlockDataRequest;

  // Other keys encrypted by the userkey
  accountKeys: AccountKeysRequest;

  // User vault data encrypted by the userkey
  accountData: AccountDataRequest;

  // Keykeeper: the account's quantum-safe private form (the same seed) as a type
  // 2 string under the new user key, which the server requires of an account
  // that has one (DESIGN.md, "Quantum-safe encryption", "Keys").
  keykeeperKemPrivateKey?: string;

  // Keykeeper: the new recovery code (where the account keeps one) and the new
  // user key's signing key, saved in the key change's own transaction
  // (KeykeeperKeyChangeRecovery; DESIGN.md, "A key change makes a new code"
  // and "A key change carries the new one").
  keykeeperRecovery?: KeykeeperKeyChangeRecoveryData;
}
