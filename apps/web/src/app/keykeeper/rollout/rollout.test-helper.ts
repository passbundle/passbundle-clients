// Test helper for the Rollout page's specs: an organization's numbers and
// one of its people, as the server sends them, at a fixed server time.
import { RolloutPerson, RolloutSummary } from "./rollout";

/** The server's time in these tests. */
export const AS_OF = "2026-12-17T12:00:00.000Z";

/** A time this many days before the server's. */
export const daysAgo = (days: number) =>
  new Date(Date.parse(AS_OF) - days * 86_400_000).toISOString();

export function summary(fields: Partial<RolloutSummary> = {}): RolloutSummary {
  return {
    organizationId: "contoso",
    name: "Contoso",
    asOf: AS_OF,
    eventLog: true,
    history: { eventLog: true, keptDays: null, since: null },
    people: { invited: 1, waiting: 1, joined: 10 },
    setUp: { extension: 8, desktop: 3, phone: 2 },
    movedIn: { sharedLogins: 42 },
    using: { activeWeek: 5, using: 6, stopped: 3, neverStarted: 1, noRecord: 0, waiting: 2 },
    safer: { twoStep: 7, wayBack: 9 },
    health: { on: true, reported: 6, weak: 4, reused: 5 },
    ...fields,
  };
}

export function person(fields: Partial<RolloutPerson> = {}): RolloutPerson {
  return {
    memberId: "m",
    name: "Ana",
    email: "ana@contoso.test",
    status: "using",
    joinedAt: daysAgo(30),
    lastActiveAt: daysAgo(0),
    lastAction: { type: 1114, at: daysAgo(0) },
    devices: [],
    twoStep: true,
    wayBack: { organization: true, code: false, strict: false },
    ...fields,
  };
}

/** Someone not let in yet, as the server sends them: their address and status, nothing else. */
export function pending(fields: Partial<RolloutPerson> = {}): RolloutPerson {
  return {
    memberId: "p",
    name: null,
    email: "dee@contoso.test",
    status: "invited",
    joinedAt: null,
    lastActiveAt: null,
    lastAction: null,
    devices: null,
    twoStep: null,
    wayBack: null,
    ...fields,
  };
}
