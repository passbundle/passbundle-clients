// Keykeeper: the username from a sign-in's first page, for its password page
// (DESIGN.md, "Saving"). Many sites ask for the username on one page and the
// password on the next, a page of its own that shows the username as text or
// not at all. Upstream forgets a submission's form data once it has handled
// it, so the password page's submission had no username, and the save prompt
// offered nothing (or, for a saved login, an update of every login for the
// site). Here a submission with a username and nothing secret is kept for
// its tab, and a later submission in that tab, on the same site, with a
// password and no username takes that username. A one-time code never gets
// here: a lone code isn't kept at all (overlay-notifications.background.ts).

import { Utils } from "@bitwarden/common/platform/misc/utils";

import { ModifyLoginCipherFormData } from "../background/abstractions/overlay-notifications.background";

/** How long a username step counts, in milliseconds: time to find a password or wait for a page. */
export const USERNAME_STEP_LIFETIME_MS = 10 * 60 * 1000;

type UsernameStep = { username: string; domain: string; at: number };

export class UsernameSteps {
  private readonly steps = new Map<number, UsernameStep>();

  constructor(private readonly now: () => number = () => Date.now()) {}

  /**
   * Keeps a username-only submission's username for the tab, or gives the
   * tab's kept username to a submission with a password and none of its own
   * on the same site (the same base domain), within the lifetime. Anything
   * else passes as it came.
   */
  apply(tabId: number, data: ModifyLoginCipherFormData): ModifyLoginCipherFormData {
    const domain = Utils.getDomain(data.uri);
    if (!domain) {
      return data;
    }
    if (data.username && !data.password && !data.newPassword) {
      this.steps.set(tabId, { username: data.username, domain, at: this.now() });
      return data;
    }
    if (data.username || (!data.password && !data.newPassword)) {
      return data;
    }
    const step = this.steps.get(tabId);
    if (step == null || step.domain !== domain || this.now() - step.at > USERNAME_STEP_LIFETIME_MS) {
      return data;
    }
    return { ...data, username: step.username };
  }

  /** Forgets a tab's username step, when the tab closes. */
  forget(tabId: number) {
    this.steps.delete(tabId);
  }
}
