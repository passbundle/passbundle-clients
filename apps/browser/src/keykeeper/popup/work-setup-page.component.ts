import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { Router } from "@angular/router";

import { keykeeperSignUpHandoff } from "@bitwarden/auth/angular";
import {
  ButtonModule,
  CalloutModule,
  FormFieldModule,
  TypographyModule,
} from "@bitwarden/components";

import { BrowserApi } from "../../platform/browser/browser-api";
import { PopupFooterComponent } from "../../platform/popup/layout/popup-footer.component";
import { PopupHeaderComponent } from "../../platform/popup/layout/popup-header.component";
import { PopupPageComponent } from "../../platform/popup/layout/popup-page.component";
import { WORK_SETUP, WorkSetupAnswer, WorkSetupStart, WorkSetupStep } from "../work-setup";
import { outcomeOf } from "../work-setup-outcome";

/** Where a code waits, so reading the email (which closes the popup) loses nothing. */
const WAITING_KEY = "keykeeper.workSetup";

type Waiting = { email: string; challenge: string; at: number };

/** How long a code works, as the server has it. */
const CODE_MS = 10 * 60 * 1000;

/**
 * Keykeeper: setting up a work account on a computer the install command set
 * up, for someone without an invitation (someone invited opens the invitation
 * their company emailed them, as the sign-in page says first). The person
 * types their work email, gets a code by email, and types it; only then does
 * the server say what it knows about the address. With no account there, the
 * sign-up page follows with the email fixed, and the account it makes joins
 * without the "Join?" question. Nothing is read from the computer to guess the
 * address. See work-setup.ts and DESIGN.md, "Joining without typing or
 * clicking (D60)", in the meta repo.
 */
@Component({
  selector: "app-keykeeper-work-setup-page",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    PopupPageComponent,
    PopupHeaderComponent,
    PopupFooterComponent,
    ButtonModule,
    CalloutModule,
    FormFieldModule,
    FormsModule,
    TypographyModule,
  ],
  template: `
    <popup-page>
      <popup-header slot="header" showBackButton [pageTitle]="title()"></popup-header>
      <section class="tw-px-1 tw-py-2" data-testid="keykeeper-work-setup">
        @switch (step()) {
          @case ("address") {
            <p bitTypography="body1">
              Type your work email. We'll email you a code to show it's yours.
            </p>
            <bit-form-field>
              <bit-label>Work email</bit-label>
              <input
                bitInput
                type="email"
                autocomplete="email"
                [(ngModel)]="email"
                data-testid="keykeeper-work-setup-email"
              />
            </bit-form-field>
          }
          @case ("code") {
            <p bitTypography="body1" data-testid="keykeeper-work-setup-sent">
              We emailed a code to {{ email }}. It works for 10 minutes.
            </p>
            <bit-form-field>
              <bit-label>Code</bit-label>
              <input
                bitInput
                type="text"
                inputmode="numeric"
                autocomplete="one-time-code"
                [(ngModel)]="code"
                data-testid="keykeeper-work-setup-code"
              />
            </bit-form-field>
          }
          @case ("told") {
            <p bitTypography="body1" data-testid="keykeeper-work-setup-told">{{ told() }}</p>
          }
          @case ("unavailable") {
            <p bitTypography="body1" data-testid="keykeeper-work-setup-unavailable">
              {{ told() }}
            </p>
          }
        }
        @if (problem(); as p) {
          <bit-callout type="danger" data-testid="keykeeper-work-setup-problem">{{
            p
          }}</bit-callout>
        }
      </section>
      <popup-footer slot="footer">
        <div class="tw-flex tw-gap-2">
          @switch (step()) {
            @case ("address") {
              <button
                bitButton
                buttonType="primary"
                type="button"
                [disabled]="busy() || email.trim() === ''"
                (click)="sendCode()"
              >
                Email me a code
              </button>
            }
            @case ("code") {
              <button
                bitButton
                buttonType="primary"
                type="button"
                [disabled]="busy() || code.trim() === ''"
                (click)="checkCode()"
              >
                Continue
              </button>
              <button bitButton buttonType="secondary" type="button" (click)="startOver()">
                Use another email
              </button>
            }
            @case ("told") {
              @if (signIn()) {
                <button bitButton buttonType="primary" type="button" (click)="toSignIn()">
                  Sign in
                </button>
              }
              <button bitButton buttonType="secondary" type="button" (click)="startOver()">
                Back
              </button>
            }
            @case ("unavailable") {
              <button bitButton buttonType="primary" type="button" (click)="toSignUp()">
                Create account
              </button>
            }
          }
        </div>
      </popup-footer>
    </popup-page>
  `,
})
export class KeykeeperWorkSetupPageComponent implements OnInit {
  private readonly router = inject(Router);

  protected readonly step = signal<"loading" | "address" | "code" | "told" | "unavailable">(
    "loading",
  );
  protected readonly title = signal("Set up PassBundle");
  protected readonly told = signal("");
  protected readonly signIn = signal(false);
  protected readonly problem = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected email = "";
  protected code = "";
  private challenge = "";

  async ngOnInit() {
    try {
      const start = await this.ask<WorkSetupStart | null>({ step: "start" });
      if (start == null || !start.codes) {
        this.told.set(
          start == null
            ? "This browser has no install command from your IT team. Create your account instead."
            : `Create your account, then join ${start.organizationName}.`,
        );
        this.step.set("unavailable");
        return;
      }
      this.title.set(`Set up PassBundle for ${start.organizationName}`);
      const waiting = (await chrome.storage.session.get(WAITING_KEY))[WAITING_KEY] as
        | Waiting
        | undefined;
      if (waiting != null && Date.now() - waiting.at < CODE_MS) {
        this.email = waiting.email;
        this.challenge = waiting.challenge;
        this.step.set("code");
        return;
      }
      this.step.set("address");
    } catch (e) {
      this.problem.set(e instanceof Error ? e.message : String(e));
      this.step.set("address");
    }
  }

  protected async sendCode() {
    await this.working(async () => {
      const email = this.email.trim().toLowerCase();
      const sent = await this.ask<{ challenge: string }>({ step: "code", email });
      this.email = email;
      this.challenge = sent.challenge;
      const waiting: Waiting = { email, challenge: sent.challenge, at: Date.now() };
      await chrome.storage.session.set({ [WAITING_KEY]: waiting });
      this.code = "";
      this.step.set("code");
    });
  }

  protected async checkCode() {
    await this.working(async () => {
      const answer = await this.ask<WorkSetupAnswer>({
        step: "verify",
        email: this.email,
        challenge: this.challenge,
        code: this.code,
      });
      await chrome.storage.session.remove(WAITING_KEY);
      const outcome = outcomeOf(this.email, answer);
      if (outcome.kind === "told") {
        this.told.set(outcome.message);
        this.signIn.set(outcome.signIn);
        this.step.set("told");
        return;
      }
      // The account made next joins without the question, on this browser,
      // within the hour; the sign-up page gets the rest in memory, never in
      // its address.
      await this.ask<boolean>({ step: "made", email: this.email });
      keykeeperSignUpHandoff.give(outcome.handoff);
      await this.router.navigate(["/finish-signup"], {
        queryParams: { email: this.email, token: outcome.signUp },
      });
    });
  }

  protected async startOver() {
    await chrome.storage.session.remove(WAITING_KEY);
    this.problem.set(null);
    this.code = "";
    this.challenge = "";
    this.step.set("address");
  }

  protected async toSignIn() {
    await this.router.navigate(["/login"], { queryParams: { email: this.email } });
  }

  protected async toSignUp() {
    await this.router.navigate(["/signup"]);
  }

  private async working(work: () => Promise<void>) {
    this.busy.set(true);
    this.problem.set(null);
    try {
      await work();
    } catch (e) {
      this.problem.set(e instanceof Error ? e.message : String(e));
    } finally {
      this.busy.set(false);
    }
  }

  /** Asks the background, which talks to the install command's server. */
  private async ask<T>(step: WorkSetupStep): Promise<T> {
    const response = await BrowserApi.sendMessageWithResponse<{
      result?: T;
      error?: { message?: string };
    }>(WORK_SETUP, step);
    if (response?.error != null) {
      throw new Error(response.error.message ?? "Something went wrong. Try again.");
    }
    return response?.result as T;
  }
}
