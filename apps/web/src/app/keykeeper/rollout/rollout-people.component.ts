import { ChangeDetectionStrategy, Component, computed, input } from "@angular/core";

import { SharedModule } from "../../shared";

import {
  dateWords,
  deviceWords,
  lastActionWords,
  lastActiveWords,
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
  /** Null for someone not let in yet: nothing about their account is shown. */
  devices: { label: string; seen: string; date: string }[] | null;
  twoStep: string;
  wayBack: string;
  ownLogins: number | null;
};

/**
 * Keykeeper: an organization's people on its Rollout page (DESIGN.md,
 * "Rollout"): "Stopped using it" and "Never started" first, then "Waiting",
 * then "Using it", each with when they joined, when they were last active and
 * what they last did, in words, their devices by kind, and their two-step
 * login and way back. Never which item, and never a device's name. Someone
 * not let in yet has their address and status only: the rest is blank.
 */
@Component({
  selector: "app-keykeeper-rollout-people",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SharedModule],
  template: `
    @if (rows().length === 0) {
      <p bitTypography="body2" data-testid="rollout-nobody">Nobody here yet.</p>
    } @else {
      <bit-table>
        <ng-container header>
          <tr>
            <th bitCell>Person</th>
            <th
              bitCell
              title="Using it, stopped using it, never started, no recorded activity, or waiting"
            >
              Status
            </th>
            <th bitCell [title]="lastActiveTitle()">Last active</th>
            <th bitCell title="The kind of thing they last did, never which item">Last did</th>
            <th bitCell title="Each kind of device they signed in on, and when it last checked in">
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
                <span class="tw-font-semibold" data-testid="rollout-person-name">{{
                  row.name
                }}</span>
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
                @if (row.devices; as devices) {
                  @for (device of devices; track $index) {
                    <span
                      class="tw-block"
                      [title]="'Last checked in ' + device.date"
                      data-testid="rollout-person-device"
                      >{{ device.label }}, {{ device.seen }}</span
                    >
                  } @empty {
                    <span class="tw-text-muted">None</span>
                  }
                }
              </td>
              @if (showOwnLogins()) {
                <td bitCell class="tw-align-top" data-testid="rollout-person-own-logins">
                  {{ row.ownLogins ?? "" }}
                </td>
              }
              <td bitCell class="tw-align-top" data-testid="rollout-person-safer">
                <span class="tw-block" data-testid="rollout-person-two-step">{{
                  row.twoStep
                }}</span>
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

  protected readonly rows = computed(() => {
    const page = this.page();
    const eventLog = page.history?.eventLog ?? page.eventLog;
    return sortPeople(page.members).map((person) => personRow(person, page.asOf, eventLog));
  });
  protected readonly lastActiveTitle = computed(() =>
    (this.page().history?.eventLog ?? this.page().eventLog)
      ? "The last time they signed in or used one of the organization's items"
      : "The last time one of their devices signed in or renewed its session",
  );
  /** Own folders come with "Work and personal": the column shows once the server sends them. */
  protected readonly showOwnLogins = computed(() =>
    this.page().members.some((person) => typeof person.ownLogins === "number"),
  );
}

/**
 * A person's row: everything in words, worked out from the server's time.
 * Someone not let in yet: their address and status, and blanks, never "no".
 * Where the history may be incomplete, nothing found is "not recorded", not
 * "never"; on a server without an event log, what someone did isn't kept.
 */
export function personRow(person: RolloutPerson, asOf: string, eventLog = true): PersonRow {
  const name = personName(person);
  const status = statusWords(person.status);
  const pending = person.status === "invited" || person.status === "waiting";
  if (pending) {
    return {
      memberId: person.memberId,
      name,
      email: person.email != null && person.email !== name ? person.email : null,
      joined: null,
      status: status.words,
      statusDetail: status.detail,
      color: statusColor(person.status),
      lastActive: "",
      lastActiveDate: null,
      lastDid: "",
      devices: null,
      twoStep: "",
      wayBack: "",
      ownLogins: null,
    };
  }
  const joined =
    person.joinedAt == null ? "Joined: not recorded" : `Joined ${dateWords(person.joinedAt)}`;
  const noRecord = person.status === "noRecord";
  const action = person.lastAction;
  let lastDid: string;
  if (action != null) {
    lastDid = `${lastActionWords(action.type)}, ${lastActiveWords(action.at, asOf)}`;
  } else if (!eventLog) {
    lastDid = "Action not recorded";
  } else if (noRecord) {
    lastDid = "Nothing recorded";
  } else {
    lastDid = "Nothing yet";
  }
  return {
    memberId: person.memberId,
    name,
    email: person.email != null && person.email !== name ? person.email : null,
    joined,
    status: status.words,
    statusDetail: status.detail,
    color: statusColor(person.status),
    lastActive: lastActiveWords(person.lastActiveAt, asOf, noRecord ? "not recorded" : "never"),
    lastActiveDate: person.lastActiveAt == null ? null : dateWords(person.lastActiveAt),
    lastDid,
    devices: (person.devices ?? []).map((device) => ({
      label: deviceWords(device.type),
      seen: lastActiveWords(device.lastSeenAt, asOf),
      date: dateWords(device.lastSeenAt),
    })),
    twoStep:
      person.twoStep == null ? "" : person.twoStep ? "Two-step login on" : "No two-step login",
    wayBack: person.wayBack == null ? "" : wayBackWords(person.wayBack),
    ownLogins: typeof person.ownLogins === "number" ? person.ownLogins : null,
  };
}
