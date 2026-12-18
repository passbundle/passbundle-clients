import { ChangeDetectionStrategy, Component, computed, input } from "@angular/core";

import { SharedModule } from "../../shared";

import {
  dateWords,
  deviceWords,
  lastActionWords,
  lastActiveWords,
  NO_EVENT_LOG,
  personName,
  RolloutPage,
  RolloutPerson,
  sortPeople,
  statusColor,
  statusWords,
  wayBackWords,
} from "./rollout";

/** One person's row, in the page's words. */
type PersonRow = {
  memberId: string;
  name: string;
  /** Their email under their name, when it isn't the name already. */
  email: string | null;
  joined: string | null;
  status: string;
  statusDetail: string | null;
  color: string;
  lastActive: string;
  lastActiveDate: string | null;
  lastDid: string;
  devices: { label: string; seen: string; date: string }[];
  twoStep: string;
  wayBack: string;
  ownLogins: number | null;
};

/**
 * Keykeeper: an organization's people on its Rollout page (DESIGN.md,
 * "Rollout"): "Stopped using it" and "Never started" first, then "Waiting",
 * then "Using it", each with when they joined, when they were last active and
 * what they last did, in words, their devices by kind, and their two-step
 * login and way back. Never which item, and never a device's name.
 */
@Component({
  selector: "app-keykeeper-rollout-people",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SharedModule],
  template: `
    @if (!page().eventLog) {
      <p bitTypography="helper" data-testid="rollout-no-event-log">{{ noEventLog }}</p>
    }
    @if (rows().length === 0) {
      <p bitTypography="body2" data-testid="rollout-nobody">Nobody here yet.</p>
    } @else {
      <bit-table>
        <ng-container header>
          <tr>
            <th bitCell>Person</th>
            <th bitCell title="Using it, stopped using it, never started, or waiting">Status</th>
            <th bitCell title="The last time they signed in or used one of the organization's items">
              Last active
            </th>
            <th bitCell title="The kind of thing they last did, never which item">Last did</th>
            <th bitCell title="Each kind of device they signed in on, and when it was last seen">
              Devices
            </th>
            @if (showOwnLogins()) {
              <th bitCell title="Logins in their own folder">Own logins</th>
            }
            <th bitCell title="Two-step login, and how they'd get back in">Safer</th>
          </tr>
        </ng-container>
        <ng-template body>
          @for (row of rows(); track row.memberId) {
            <tr bitRow data-testid="rollout-person" [attr.data-email]="row.email ?? row.name">
              <!-- A long email breaks rather than widening the page. -->
              <td bitCell class="tw-align-top" style="overflow-wrap: anywhere">
                <span class="tw-font-semibold" data-testid="rollout-person-name">{{ row.name }}</span>
                @if (row.email) {
                  <small class="tw-block tw-text-muted">{{ row.email }}</small>
                }
                @if (row.joined) {
                  <small class="tw-block tw-text-muted" data-testid="rollout-person-joined">{{
                    row.joined
                  }}</small>
                }
              </td>
              <td bitCell class="tw-align-top" data-testid="rollout-person-status">
                <span class="tw-inline-flex tw-items-center tw-gap-1 tw-whitespace-nowrap">
                  <span
                    class="tw-inline-block tw-size-2 tw-shrink-0 tw-rounded-full"
                    [class]="row.color"
                    aria-hidden="true"
                  ></span>
                  {{ row.status }}
                </span>
                @if (row.statusDetail) {
                  <small class="tw-block tw-text-muted">{{ row.statusDetail }}</small>
                }
              </td>
              <td
                bitCell
                class="tw-align-top"
                [attr.title]="row.lastActiveDate"
                data-testid="rollout-person-last-active"
              >
                {{ row.lastActive }}
              </td>
              <td bitCell class="tw-align-top" data-testid="rollout-person-last-did">
                {{ row.lastDid }}
              </td>
              <td bitCell class="tw-align-top" data-testid="rollout-person-devices">
                @for (device of row.devices; track $index) {
                  <span class="tw-block" [title]="device.date" data-testid="rollout-person-device"
                    >{{ device.label }}, {{ device.seen }}</span
                  >
                } @empty {
                  <span class="tw-text-muted">None</span>
                }
              </td>
              @if (showOwnLogins()) {
                <td bitCell class="tw-align-top" data-testid="rollout-person-own-logins">
                  {{ row.ownLogins ?? "" }}
                </td>
              }
              <td bitCell class="tw-align-top" data-testid="rollout-person-safer">
                <span class="tw-block" data-testid="rollout-person-two-step">{{ row.twoStep }}</span>
                <small class="tw-block tw-text-muted" data-testid="rollout-person-way-back">{{
                  row.wayBack
                }}</small>
              </td>
            </tr>
          }
        </ng-template>
      </bit-table>
    }
  `,
})
export class KeykeeperRolloutPeopleComponent {
  readonly page = input.required<RolloutPage>();

  protected readonly noEventLog = NO_EVENT_LOG;
  protected readonly rows = computed(() => {
    const page = this.page();
    return sortPeople(page.members).map((person) => personRow(person, page.asOf));
  });
  /** Own folders come with "Work and personal": the column shows once the server sends them. */
  protected readonly showOwnLogins = computed(() =>
    this.page().members.some((person) => typeof person.ownLogins === "number"),
  );
}

/** A person's row: everything in words, worked out from the server's time. */
export function personRow(person: RolloutPerson, asOf: string): PersonRow {
  const name = personName(person);
  const status = statusWords(person.status);
  const joinedPeople = person.status !== "invited" && person.status !== "waiting";
  let joined: string | null = null;
  if (joinedPeople) {
    joined =
      person.joinedAt == null ? "Joined: not recorded" : `Joined ${dateWords(person.joinedAt)}`;
  }
  const action = person.lastAction;
  const lastDid =
    action == null
      ? "Nothing yet"
      : `${lastActionWords(action.type)}, ${lastActiveWords(action.at, asOf)}`;
  return {
    memberId: person.memberId,
    name,
    email: person.email != null && person.email !== name ? person.email : null,
    joined,
    status: status.words,
    statusDetail: status.detail,
    color: statusColor(person.status),
    lastActive: lastActiveWords(person.lastActiveAt, asOf),
    lastActiveDate: person.lastActiveAt == null ? null : dateWords(person.lastActiveAt),
    lastDid,
    devices: person.devices.map((device) => ({
      label: deviceWords(device.type),
      seen: lastActiveWords(device.lastSeenAt, asOf),
      date: dateWords(device.lastSeenAt),
    })),
    twoStep: person.twoStep ? "Two-step login on" : "No two-step login",
    wayBack: wayBackWords(person.wayBack),
    ownLogins: typeof person.ownLogins === "number" ? person.ownLogins : null,
  };
}
