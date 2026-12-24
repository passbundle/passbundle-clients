// Keykeeper: server flags and exact wording for "Add a second step" at personal
// sign-up, its Skip confirm dialog, and the reminder line shown 7 days after
// skipping (DESIGN.md, "Two-step login at sign-up (D47.2)").

import { ApiService } from "../../abstractions/api.service";

export type KeykeeperSecondStepServerConfig = {
  sendsEmail: boolean;
  newDeviceCheck: boolean;
};

export type KeykeeperSecondStepSkipOptions = KeykeeperSecondStepServerConfig & {
  strict: boolean;
};

const DEFAULT_SKIP_MESSAGES: Record<string, string> = {
  keykeeperSecondStepSkipFirstWithEmail:
    "Without a second step, someone who gets your master password (from a fake sign-in page, say, or a password you reused somewhere) can sign in on a new device once they get past a check by email.",
  keykeeperSecondStepSkipFirstCheckOff:
    "Without a second step, someone who gets your master password (from a fake sign-in page, say, or a password you reused somewhere) can sign in on a new device with it alone.",
  keykeeperSecondStepSkipFirstNoEmail:
    "Without a second step, someone who gets your master password (from a fake sign-in page, say, or a password you reused somewhere) can sign in on a new device: at once if none of your devices can approve it, or after 24 hours if you don't answer.",
  keykeeperSecondStepSkipSecondWithEmail:
    "If they also get into your email, your recovery code would get them into your vault after 3 days, unless you cancel it from one of your devices.",
  keykeeperSecondStepSkipSecondNoEmail:
    "Your recovery code alone would get them into your vault after 3 days, unless you cancel it from one of your devices.",
  keykeeperSecondStepSkipThird: "You can add a second step any time in Settings.",
};

/**
 * Asks `GET /api/config` unauthenticated for `keykeeper.sendsEmail` and
 * `keykeeper.newDeviceCheck`. Any missing field or failed request defaults to
 * email and the new-device check both being on.
 */
export async function fetchKeykeeperSecondStepConfig(
  apiService: Pick<ApiService, "send"> | null | undefined,
): Promise<KeykeeperSecondStepServerConfig> {
  if (apiService == null) {
    return { sendsEmail: true, newDeviceCheck: true };
  }
  try {
    const response = (await apiService.send("GET", "/config", null, false, true)) as {
      keykeeper?: { sendsEmail?: unknown; newDeviceCheck?: unknown };
      Keykeeper?: { SendsEmail?: unknown; NewDeviceCheck?: unknown };
    } | null;
    const sendsEmail = response?.keykeeper?.sendsEmail ?? response?.Keykeeper?.SendsEmail;
    const newDeviceCheck =
      response?.keykeeper?.newDeviceCheck ?? response?.Keykeeper?.NewDeviceCheck;
    return {
      sendsEmail: sendsEmail !== false,
      newDeviceCheck: newDeviceCheck !== false,
    };
  } catch {
    return { sendsEmail: true, newDeviceCheck: true };
  }
}

/**
 * The message keys for Skip's confirm dialog on this server. Helpers have not
 * shipped, so no sentence names helpers; with Strict chosen, the second
 * sentence is left out altogether.
 */
export function secondStepSkipConfirmKeys(
  options: KeykeeperSecondStepSkipOptions,
): readonly string[] {
  const firstKey = !options.newDeviceCheck
    ? "keykeeperSecondStepSkipFirstCheckOff"
    : options.sendsEmail
      ? "keykeeperSecondStepSkipFirstWithEmail"
      : "keykeeperSecondStepSkipFirstNoEmail";

  if (options.strict) {
    return [firstKey, "keykeeperSecondStepSkipThird"];
  }

  const secondKey = options.sendsEmail
    ? "keykeeperSecondStepSkipSecondWithEmail"
    : "keykeeperSecondStepSkipSecondNoEmail";

  return [firstKey, secondKey, "keykeeperSecondStepSkipThird"];
}

/**
 * Builds Skip's confirm text for this server, translating via `translate` when
 * given (falling back to the design's English sentences when a mock translator
 * echoes the key).
 */
export function secondStepSkipConfirmText(
  options: KeykeeperSecondStepSkipOptions,
  translate?: (key: string) => string,
): string {
  return secondStepSkipConfirmKeys(options)
    .map((key) => {
      const translated = translate?.(key);
      return translated && translated !== key ? translated : DEFAULT_SKIP_MESSAGES[key];
    })
    .join(" ");
}

/**
 * The one-line reminder shown over the vault from 7 days after skipping
 * two-step login at sign-up, chosen for this server.
 */
export function secondStepWeekAfterText(config: KeykeeperSecondStepServerConfig): string {
  if (!config.newDeviceCheck) {
    return "Without a second step, your master password alone is enough to sign in on a new device.";
  }
  if (!config.sendsEmail) {
    return "Without a second step, your master password alone can be enough to sign in on a new device.";
  }
  return "Without a second step, your master password and a check by email are enough to sign in on a new device.";
}
