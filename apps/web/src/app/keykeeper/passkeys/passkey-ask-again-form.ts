import { FormControl, FormGroup } from "@angular/forms";

import {
  chosenPasskeySites,
  PasskeyAskAgain,
  PasskeyAskAgainMode,
} from "@bitwarden/common/admin-console/keykeeper/passkey-ask-again";

/**
 * Keykeeper: the form a person's and an organization's "Ask again before signing in with a
 * passkey" share (DESIGN.md, "Asking again before a passkey sign-in (D38)"): the three choices,
 * and the sites, one per line, for the third.
 */
export function passkeyAskAgainForm() {
  return new FormGroup({
    mode: new FormControl<PasskeyAskAgainMode>("off", { nonNullable: true }),
    sites: new FormControl("", { nonNullable: true }),
  });
}

export type PasskeyAskAgainForm = ReturnType<typeof passkeyAskAgainForm>;

/** Puts a setting in the form. */
export function showInForm(form: PasskeyAskAgainForm, setting: PasskeyAskAgain) {
  form.setValue({ mode: setting.mode, sites: setting.sites.join("\n") });
}

/**
 * What the form asks for, its sites checked by the same rules as the server's and the apps', or
 * the words for the line that isn't a site.
 */
export function readForm(form: PasskeyAskAgainForm): PasskeyAskAgain | { error: string } {
  const mode = form.controls.mode.value;
  if (mode !== "chosenSites") {
    return { mode, sites: [] };
  }
  const checked = chosenPasskeySites(form.controls.sites.value.split("\n"));
  return "error" in checked ? checked : { mode, sites: checked.sites };
}
