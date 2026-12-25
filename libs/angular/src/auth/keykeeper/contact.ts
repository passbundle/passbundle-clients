import { inject, Signal } from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import { map } from "rxjs";

import {
  EnvironmentService,
  Region,
} from "@bitwarden/common/platform/abstractions/environment.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";

/** Keykeeper: who someone who can't sign in can ask. */
export type KeykeeperContact = {
  /**
   * The service's own vault, or a server someone else runs. Before sign-in
   * that's the environment the sign-in and sign-up pages talk to.
   */
  where: Signal<"service" | "own" | undefined>;
  /**
   * The website's Contact page. The brand step writes its address from
   * brand.json, so it's never typed here; a build without it shows no link.
   */
  page: string | null;
};

/** For a component's field: it injects what it reads. */
export function injectKeykeeperContact(): KeykeeperContact {
  const page = inject(I18nService).t("keykeeperContactPage");
  return {
    where: toSignal(
      inject(EnvironmentService).globalEnvironment$.pipe(
        map((environment) =>
          environment.getRegion() === Region.SelfHosted ? ("own" as const) : ("service" as const),
        ),
      ),
    ),
    // An https address, or nothing: a missing message comes back empty or as its own key.
    page: typeof page === "string" && page.startsWith("https://") ? page : null,
  };
}
