import { ChangeDetectionStrategy, Component, effect, input, signal } from "@angular/core";
import { FormControl, FormGroup } from "@angular/forms";

import { OrgExtensionInventorySetting } from "@bitwarden/admin-console/common";
import { plainErrorMessage } from "@bitwarden/common/platform/keykeeper/plain-errors";
import { DialogService, ToastService } from "@bitwarden/components";

import { SharedModule } from "../../shared";
import { KeykeeperMspApiService } from "../msp/msp-api.service";

/**
 * Keykeeper: "Browser extensions on computers" on an organization's Settings
 * page, for its owners and admins (and its MSP's admins); the server answers
 * no one else, and the card stays hidden. On, each member's desktop app
 * reports the browser extensions on their computer (every profile on a
 * computer the install command set up, work profiles on others), and
 * Reports shows them; flagged ones go in the event log. Off, the reports no
 * other organization sees are deleted. See DESIGN.md, "Browser extension
 * management".
 */
@Component({
  selector: "app-keykeeper-extension-inventory-setting",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SharedModule],
  template: `
    @if (setting(); as s) {
      <section data-testid="extension-inventory-setting">
        <h1 bitTypography="h1" class="tw-mt-16 tw-pb-2.5">Browser extensions on computers</h1>
        <p bitTypography="body1">
          Each member's PassBundle desktop app reports the browser extensions on their computer:
          every profile on computers your install command set up, and work profiles on others.
          Owners and admins see them in Reports, and a flagged extension, such as another password
          manager, goes in the event log. Never what anyone does in the browser. Members are told
          in the app's settings.
        </p>
        @if (s.msp) {
          <p bitTypography="body2" data-testid="extension-inventory-setting-msp">
            On by default for {{ s.msp.name }}'s clients. Changing it here makes it this
            organization's own setting.
          </p>
        }
        <form
          [formGroup]="form"
          [bitSubmit]="save"
          aria-label="Browser extensions on computers"
        >
          <bit-form-control>
            <input type="checkbox" bitCheckbox formControlName="enabled" />
            <bit-label>See the browser extensions on members' computers</bit-label>
            <bit-hint>
              Off, members' apps stop reporting them, and the reports already sent are deleted
              unless another organization of theirs sees them.
            </bit-hint>
          </bit-form-control>
          <button bitButton bitFormButton buttonType="primary" type="submit">Save</button>
        </form>
      </section>
    }
  `,
})
export class KeykeeperExtensionInventorySettingComponent {
  readonly organizationId = input.required<string>();

  protected readonly setting = signal<OrgExtensionInventorySetting | null>(null);
  protected readonly form = new FormGroup({
    enabled: new FormControl(false, { nonNullable: true }),
  });

  constructor(
    private readonly api: KeykeeperMspApiService,
    private readonly dialogService: DialogService,
    private readonly toastService: ToastService,
  ) {
    effect(() => {
      const id = this.organizationId();
      // Not an owner or admin: the server says not found, and the card stays hidden.
      this.api.getOrgExtensionInventory(id).then(
        (s) => this.show(s),
        () => this.setting.set(null),
      );
    });
  }

  private show(setting: OrgExtensionInventorySetting) {
    this.setting.set(setting);
    this.form.controls.enabled.setValue(setting.enabled);
  }

  protected readonly save = async () => {
    const current = this.setting();
    const enabled = this.form.controls.enabled.value;
    if (current?.enabled && !enabled) {
      const confirmed = await this.dialogService.openSimpleDialog({
        title: "Turn off Browser extensions on computers?",
        content:
          "Owners and admins stop seeing the browser extensions on members' computers, and the reports members' apps already sent are deleted unless another organization of theirs sees them. The alerts already in the event log stay. The change goes in the event log.",
        acceptButtonText: "Turn it off",
        type: "warning",
      });
      if (!confirmed) {
        this.show(current);
        return;
      }
    }
    try {
      const saved = await this.api.setOrgExtensionInventory(this.organizationId(), enabled);
      this.show(saved);
      this.toastService.showToast({
        variant: "success",
        message: saved.enabled
          ? "Browser extensions on computers is on"
          : "Browser extensions on computers is off",
      });
    } catch (e) {
      this.toastService.showToast({ variant: "error", message: plainErrorMessage(e) });
    }
  };
}
