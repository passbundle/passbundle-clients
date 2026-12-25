import {
  ChangeDetectionStrategy,
  Component,
  Injectable,
  computed,
  inject,
  input,
  signal,
} from "@angular/core";
import { Router } from "@angular/router";

import { ButtonModule, CalloutModule } from "@bitwarden/components";

/**
 * Where someone was when they went to set up two-step login, and what they
 * had typed there: making an MSP or a business organization needs two-step
 * login that counts first (DESIGN.md, "Two-step login for admins"), and
 * without it the server would end their session at once.
 */
export type TwoStepDetour = {
  /** The page to go back to. Only these two, never one from a link. */
  path: "/msp" | "/create-organization";
  /** What the way back says, such as "Set up your MSP". */
  label: string;
  /** The name they'd typed. */
  name: string;
  /** For a new organization, what it's for. */
  preset?: "business" | "family";
  /** Left to make a recovery code rather than to set up two-step login. */
  recoveryCode?: boolean;
};

/**
 * Keykeeper: remembers, for this tab and in memory only, the form someone
 * left to set up two-step login, or to make a recovery code, so that page can
 * offer the way back and the form comes back as they left it.
 */
@Injectable({ providedIn: "root" })
export class KeykeeperTwoStepDetour {
  private readonly router = inject(Router);
  private readonly detour = signal<TwoStepDetour | null>(null);
  readonly current = this.detour.asReadonly();

  /** Goes to the Two-step login page, or Getting back in, remembering the way back. */
  async start(detour: TwoStepDetour) {
    this.detour.set(detour);
    const page = detour.recoveryCode ? "getting-back-in" : "two-factor";
    await this.router.navigate([`/settings/security/${page}`]);
  }

  /** The form left on this page, once: coming back takes it. */
  take(path: TwoStepDetour["path"]): TwoStepDetour | null {
    const detour = this.detour();
    if (detour?.path !== path) {
      return null;
    }
    this.detour.set(null);
    return detour;
  }

  async goBack() {
    const detour = this.detour();
    if (detour != null) {
      await this.router.navigate([detour.path]);
    }
  }
}

/** Keykeeper: on the Two-step login page and Getting back in, the way back to the form someone left to come here. */
@Component({
  selector: "app-keykeeper-two-step-detour",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonModule, CalloutModule],
  template: `
    @if (left(); as d) {
      <bit-callout type="info" [title]="null" data-testid="two-step-detour">
        <p>
          @if (recoveryCode()) {
            Make a recovery code below, then go back to finish.
          } @else {
            Turn on an authenticator app, a security key or passkey, or Duo below (email codes don't
            count here), then go back to finish.
          }
          @if (d.name.trim() !== "") {
            {{ d.name }} is still filled in.
          }
        </p>
        <button bitButton buttonType="primary" type="button" (click)="detour.goBack()">
          Back to {{ d.label }}
        </button>
      </bit-callout>
    }
  `,
})
export class KeykeeperTwoStepDetourComponent {
  /** On Getting back in: for someone who left the form to make a recovery code. */
  readonly recoveryCode = input(false);
  protected readonly detour = inject(KeykeeperTwoStepDetour);
  /** The form left for this page, not for the other one. */
  protected readonly left = computed(() => {
    const detour = this.detour.current();
    return (detour?.recoveryCode ?? false) === this.recoveryCode() ? detour : null;
  });
}
