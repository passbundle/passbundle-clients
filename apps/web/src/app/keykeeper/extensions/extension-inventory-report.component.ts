import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  OnInit,
  signal,
} from "@angular/core";
import { ActivatedRoute } from "@angular/router";
import { firstValueFrom } from "rxjs";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";

import { HeaderModule } from "../../layouts/header/header.module";
import { SharedModule } from "../../shared";

import {
  ADMIN_PRIVACY_LINE,
  byComputer,
  byExtension,
  ExtensionFlag,
  ExtensionInventory,
  FLAG_WORDS,
  InventoryComputer,
  inventorySummary,
} from "./extension-inventory";

type View = "extension" | "computer";

/**
 * Keykeeper: "Browser extensions" in an organization's Reports, for its owners
 * and admins: the extensions on the computers its people's desktop apps
 * report, by extension (on how many computers, with its flags, and who
 * reported it) and by computer (a shared computer once, with each person's
 * dated report and its profiles). A read that couldn't be finished says so
 * and when the last complete one came, never "No extensions". Another profile
 * than a work one is never named. While the organization has the inventory off, the page says
 * so and where to turn it on, and lists nothing. See DESIGN.md, "Browser
 * extension management".
 */
@Component({
  selector: "app-keykeeper-extension-inventory-report",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SharedModule, HeaderModule],
  template: `
    <app-header></app-header>
    <bit-container>
      <div data-testid="extension-inventory">
        <p bitTypography="body1" data-testid="extension-inventory-privacy">{{ privacyLine }}</p>
        @if (loading()) {
          <bit-icon name="bwi-spinner" class="bwi-spin tw-text-muted" title="Loading"></bit-icon>
          <span class="tw-sr-only">Loading</span>
        } @else if (failed()) {
          <bit-callout type="danger" title="The browser extensions didn't load">
            Check your connection and open this page again.
          </bit-callout>
        } @else if (off()) {
          <bit-callout type="info" [title]="null" data-testid="extension-inventory-off">
            Browser extensions on computers is off for this organization, so its people's apps don't
            report them.
            <a bitLink [routerLink]="settingsLink()">Turn it on in Joining and security</a>
          </bit-callout>
        } @else {
          <p bitTypography="body2" data-testid="extension-inventory-summary">{{ summary() }}</p>
          @if (computers().length > 0) {
            <bit-toggle-group
              class="tw-mb-4"
              label="Show browser extensions"
              [selected]="view()"
              (selectedChange)="show($event)"
            >
              <bit-toggle value="extension">By extension</bit-toggle>
              <bit-toggle value="computer">By computer</bit-toggle>
            </bit-toggle-group>
          }
          @if (view() === "extension") {
            @if (extensions().length > 0) {
              <bit-table>
                <ng-container header>
                  <tr>
                    <th bitCell>Extension</th>
                    <th bitCell>Flags</th>
                    <th bitCell>Computers</th>
                  </tr>
                </ng-container>
                <ng-template body>
                  @for (row of extensions(); track row.id) {
                    <tr bitRow data-testid="extension-row" [attr.data-extension-id]="row.id">
                      <td bitCell>
                        {{ row.name }}
                        <small class="tw-block tw-text-muted">
                          {{ row.browsers.join(", ") }} · {{ row.id }}
                        </small>
                      </td>
                      <td bitCell class="tw-space-x-1">
                        @for (flag of row.flags; track flag) {
                          <span
                            bitBadge
                            data-testid="extension-flag"
                            [variant]="flagVariant(flag)"
                            >{{ flagWord(flag) }}</span
                          >
                        } @empty {
                          <span class="tw-text-muted">None</span>
                        }
                      </td>
                      <td bitCell>
                        <button
                          type="button"
                          bitLink
                          class="tw-text-start"
                          data-testid="extension-computers-toggle"
                          [attr.aria-expanded]="isOpen(row.id)"
                          (click)="toggle(row.id)"
                        >
                          {{
                            row.computers.length === 1
                              ? "1 computer"
                              : row.computers.length + " computers"
                          }}
                        </button>
                      </td>
                    </tr>
                    @if (isOpen(row.id)) {
                      <tr bitRow data-testid="extension-computers">
                        <td bitCell colspan="3">
                          <ul class="tw-mb-0 tw-ps-5">
                            @for (place of row.computers; track place.deviceId) {
                              <li data-testid="extension-computer">
                                {{ place.computer }}: {{ place.people.join(", ") }}
                              </li>
                            }
                          </ul>
                        </td>
                      </tr>
                    }
                  }
                </ng-template>
              </bit-table>
            }
          } @else {
            @for (machine of machines(); track machine.deviceId) {
              <section
                class="tw-mb-8"
                data-testid="computer-row"
                [attr.data-computer]="machine.computer"
                [attr.aria-label]="machine.computer"
              >
                <h2 bitTypography="h3" class="tw-mb-1">{{ machine.computer }}</h2>
                @for (report of machine.reports; track report.memberId) {
                  <div data-testid="computer-report" [attr.data-member-id]="report.memberId">
                    <p bitTypography="body2" class="tw-text-muted">
                      {{ report.person }}. Last reported {{ when(report.reportedAt) }}.
                    </p>
                    @if (!report.complete) {
                      <p bitTypography="body2" data-testid="computer-incomplete">
                        Incomplete: a browser's file couldn't be read, or there was more than a
                        report holds, so some extensions may be missing.
                        @if (report.completeAt) {
                          Last complete read {{ when(report.completeAt) }}.
                        } @else {
                          No complete read yet.
                        }
                      </p>
                    }
                    @for (profile of report.profiles; track $index) {
                      <h3 bitTypography="h5" class="tw-mt-4" data-testid="profile-label">
                        {{ profile.browser }}, {{ profile.label }}
                      </h3>
                      @if (profile.extensions.length === 0) {
                        <p bitTypography="body2" class="tw-text-muted">
                          {{ report.complete ? "No extensions." : "None read." }}
                        </p>
                      } @else {
                        <bit-table>
                          <ng-container header>
                            <tr>
                              <th bitCell>Extension</th>
                              <th bitCell>Version</th>
                              <th bitCell>From</th>
                              <th bitCell>On</th>
                              <th bitCell>Flags</th>
                            </tr>
                          </ng-container>
                          <ng-template body>
                            @for (extension of profile.extensions; track $index) {
                              <tr
                                bitRow
                                data-testid="computer-extension"
                                [attr.data-extension-id]="extension.id"
                              >
                                <td bitCell>{{ extension.name }}</td>
                                <td bitCell>{{ extension.version }}</td>
                                <td bitCell>{{ extension.sourceWords }}</td>
                                <td bitCell>{{ extension.enabled ? "On" : "Off" }}</td>
                                <td bitCell class="tw-space-x-1">
                                  @for (word of extension.flagWords; track word) {
                                    <span bitBadge variant="warning" data-testid="extension-flag">{{
                                      word
                                    }}</span>
                                  } @empty {
                                    <span class="tw-text-muted">None</span>
                                  }
                                </td>
                              </tr>
                            }
                          </ng-template>
                        </bit-table>
                      }
                    } @empty {
                      <p bitTypography="body2" class="tw-text-muted">
                        {{
                          report.complete
                            ? "No browser profiles with extensions."
                            : "No browser profiles read."
                        }}
                      </p>
                    }
                  </div>
                }
              </section>
            }
          }
        }
      </div>
    </bit-container>
  `,
})
export class KeykeeperExtensionInventoryReportComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly apiService = inject(ApiService);
  private readonly logService = inject(LogService);

  protected readonly privacyLine = ADMIN_PRIVACY_LINE;
  protected readonly loading = signal(true);
  protected readonly failed = signal(false);
  /** The organization has "Browser extensions on computers" off. */
  protected readonly off = signal(false);
  protected readonly settingsLink = signal<string[]>([]);
  protected readonly computers = signal<InventoryComputer[]>([]);
  protected readonly view = signal<View>("extension");
  private readonly open = signal<ReadonlySet<string>>(new Set());

  protected readonly extensions = computed(() => byExtension(this.computers()));
  protected readonly machines = computed(() => byComputer(this.computers()));
  protected readonly summary = computed(() => inventorySummary(this.computers()));

  async ngOnInit() {
    const params = await firstValueFrom((this.route.parent?.parent ?? this.route).params);
    await this.load(params.organizationId);
  }

  async load(organizationId: string) {
    this.loading.set(true);
    this.failed.set(false);
    this.off.set(false);
    this.settingsLink.set(["/organizations", organizationId, "settings", "joining"]);
    try {
      const response: ExtensionInventory | null = await this.apiService.send(
        "GET",
        `/keykeeper/organizations/${encodeURIComponent(organizationId)}/extension-inventory`,
        null,
        true,
        true,
      );
      this.off.set(response?.on === false);
      this.computers.set(response?.on === false ? [] : (response?.computers ?? []));
    } catch (e) {
      this.logService.error(e);
      this.failed.set(true);
    } finally {
      this.loading.set(false);
    }
  }

  protected show(next: unknown) {
    this.view.set(next === "computer" ? "computer" : "extension");
  }

  protected isOpen(id: string): boolean {
    return this.open().has(id);
  }

  protected toggle(id: string) {
    const next = new Set(this.open());
    if (!next.delete(id)) {
      next.add(id);
    }
    this.open.set(next);
  }

  protected flagWord(flag: ExtensionFlag): string {
    return FLAG_WORDS[flag];
  }

  /** Another password manager stands out from the rest. */
  protected flagVariant(flag: ExtensionFlag): "danger" | "warning" {
    return flag === "passwordManager" ? "danger" : "warning";
  }

  protected when(date: string): string {
    return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(
      new Date(date),
    );
  }
}
