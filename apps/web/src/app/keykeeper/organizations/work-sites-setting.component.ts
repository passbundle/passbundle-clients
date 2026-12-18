import { ChangeDetectionStrategy, Component, effect, input, signal } from "@angular/core";
import { FormControl, FormGroup } from "@angular/forms";
import { firstValueFrom } from "rxjs";

import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { parseWorkSites } from "@bitwarden/common/admin-console/keykeeper/org-sites";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { getUserId } from "@bitwarden/common/auth/services/account.service";
import { plainErrorMessage } from "@bitwarden/common/platform/keykeeper/plain-errors";
import { ToastService } from "@bitwarden/components";

import { SharedModule } from "../../shared";
import { KeykeeperMspApiService } from "../msp/msp-api.service";

/**
 * Keykeeper: the organization's work sites, on its Joining and security page,
 * for its owners and admins; the server answers no one else, and the card
 * stays hidden. A login for one of them counts as work for everyone in the
 * organization, whatever its username, in each person's own apps. See
 * DESIGN.md, "Work and personal", "Work sites".
 */
@Component({
  selector: "app-keykeeper-work-sites-setting",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SharedModule],
  template: `
    @if (shown()) {
      <section data-testid="work-sites-setting">
        <h1 bitTypography="h1" class="tw-mt-16 tw-pb-2.5">Work sites</h1>
        <p bitTypography="body1" data-testid="work-sites-setting-about">
          A login for one of these sites counts as work for everyone in {{ organizationName() }},
          whatever its username: saving it offers Work, and imports put it in the person's own
          folder. Each person's apps check this on their own device; nothing about their logins is
          sent.
        </p>
        <form [formGroup]="form" [bitSubmit]="save" aria-label="Work sites">
          <bit-form-field>
            <bit-label>Work sites</bit-label>
            <textarea bitInput rows="5" formControlName="sites"></textarea>
            <bit-hint>One per line, such as intuit.com. Each covers its subdomains.</bit-hint>
          </bit-form-field>
          <button bitButton bitFormButton buttonType="primary" type="submit">Save</button>
        </form>
      </section>
    }
  `,
})
export class KeykeeperWorkSitesSettingComponent {
  readonly organizationId = input.required<string>();

  protected readonly shown = signal(false);
  protected readonly organizationName = signal("your organization");
  protected readonly form = new FormGroup({
    sites: new FormControl("", { nonNullable: true }),
  });

  constructor(
    private readonly api: KeykeeperMspApiService,
    private readonly toastService: ToastService,
    private readonly organizationService: OrganizationService,
    private readonly accountService: AccountService,
  ) {
    effect(() => {
      const id = this.organizationId();
      // Not an owner or admin: the server says not found, and the card stays hidden.
      this.api.getOrgWorkSites(id).then(
        (sites) => this.show(sites),
        () => this.shown.set(false),
      );
      void this.nameOf(id);
    });
  }

  private show(sites: string[]) {
    this.form.controls.sites.setValue(sites.join("\n"));
    this.shown.set(true);
  }

  private async nameOf(id: string) {
    try {
      const userId = await firstValueFrom(this.accountService.activeAccount$.pipe(getUserId));
      const organizations = await firstValueFrom(this.organizationService.organizations$(userId));
      const name = organizations.find((o) => o.id === id)?.name;
      if (name) {
        this.organizationName.set(name);
      }
    } catch {
      // The sentence says "your organization" instead.
    }
  }

  protected readonly save = async () => {
    const parsed = parseWorkSites(this.form.controls.sites.value);
    if ("error" in parsed) {
      this.toastService.showToast({ variant: "error", message: parsed.error });
      return;
    }
    try {
      this.show(await this.api.setOrgWorkSites(this.organizationId(), parsed.sites));
      this.toastService.showToast({ variant: "success", message: "Saved." });
    } catch (e) {
      this.toastService.showToast({ variant: "error", message: plainErrorMessage(e) });
    }
  };
}
