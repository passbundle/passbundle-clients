// Keykeeper: "This wasn't me" on a signed-in device, for a recovery another
// device finished (DESIGN.md, "Sign-in history and 'This wasn't me'"): the
// devices' notice "Your account was recovered on <device> at <time>." and
// the "finished" item in what ended offer it, beside the sign-in history. It
// asks first, as the email link's page does ("Sign out <device> and change
// your master password?"), then asks the server to do what that link does
// (POST /api/keykeeper/recovered/<id>/not-me), then says what that page says.
// The account's next unlock on every device asks for a new master password.

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import {
  KeykeeperNotMeDoneWords,
  keykeeperNotMeDoneWords,
  keykeeperRecoveredNotMe,
} from "@bitwarden/common/auth/keykeeper/email-links";
import { keykeeperRecoveryErrorText } from "@bitwarden/common/auth/keykeeper/recovery-request";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { DialogService } from "@bitwarden/components";

export type KeykeeperRecoveredNotMeDeps = {
  apiService: Pick<ApiService, "send">;
  dialogService: Pick<DialogService, "openSimpleDialog">;
  i18nService: Pick<I18nService, "t">;
};

/**
 * Asks, then answers the recovery `id` that `device` finished with "This
 * wasn't me", then says what was done. What it said, or null when the person
 * said no or the server refused (its sentence is said then).
 */
export async function keykeeperAnswerRecoveredNotMe(
  recovery: { id: string; device: string | null },
  deps: KeykeeperRecoveredNotMeDeps,
): Promise<KeykeeperNotMeDoneWords | null> {
  const t = (key: string, ...args: string[]) => deps.i18nService.t(key, ...args);
  const device = recovery.device ?? t("keykeeperRecoveryUnknownDevice");
  const confirmed = await deps.dialogService.openSimpleDialog({
    title: t("keykeeperRecoveryThisWasntMe"),
    content: t("keykeeperNotMeQuestion", device),
    acceptButtonText: t("keykeeperEmailLinkSignItOut"),
    type: "warning",
  });
  if (!confirmed) {
    return null;
  }

  let words: KeykeeperNotMeDoneWords;
  try {
    words = keykeeperNotMeDoneWords(
      await keykeeperRecoveredNotMe(deps.apiService, recovery.id),
      device,
      t,
    );
  } catch (e) {
    await deps.dialogService.openSimpleDialog({
      title: t("keykeeperRecoveryThisWasntMe"),
      content: keykeeperRecoveryErrorText(e),
      acceptButtonText: t("keykeeperRecoveryClose"),
      cancelButtonText: null,
      type: "danger",
    });
    return null;
  }

  await deps.dialogService.openSimpleDialog({
    title: t("keykeeperRecoveryThisWasntMe"),
    content: words.changeKeyLater
      ? `${words.sentence} ${t("keykeeperNotMeChangeKeyOnceBack")}`
      : words.sentence,
    acceptButtonText: t("keykeeperRecoveryClose"),
    cancelButtonText: null,
    type: "success",
  });
  return words;
}
