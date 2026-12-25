/**
 * Keykeeper: which plan banners someone sees, and what each says (DESIGN.md,
 * "Plans and billing", "What happens when payment stops"), from
 * `keykeeperPlan` only:
 *
 * - to whoever manages a plan, from 7 days before its trial (or a free
 *   offer) ends;
 * - to whoever pays, while a payment is due;
 * - once an organization's plan has ended, to everyone in it where the
 *   server says when only its own owners can open its shared items
 *   (`ownersOnlyFrom`), since it's their access that stops, and otherwise to
 *   its owners and admins. It says when that happens, and once it has,
 *   whether the person reading can still open them.
 *
 * A client of an MSP gets no trial or payment banner of its own: the pool is
 * the MSP's admins' to pay for, and they see it in the MSP console. Each
 * banner can be put away for the rest of the day.
 */
import { KEYKEEPER_PLAN_DISK, UserKeyDefinition } from "@bitwarden/state";

import { KeykeeperPlan, KeykeeperPlanEnforced } from "./keykeeper-plan";
import { DateInWords, paymentNoteWords, PlanWhose, Translate } from "./plan-words";

/** How long before a trial or a free offer ends its banner shows. */
export const TRIAL_BANNER_DAYS = 7;

const DAY = 86_400_000;

export type KeykeeperPlanBannerKind = "trialEnding" | "paymentDue" | "ended";

export type KeykeeperPlanBanner = {
  kind: KeykeeperPlanBannerKind;
  whose: PlanWhose;
  plan: KeykeeperPlanEnforced;
  /** Whether the person can open the Plan page it's about, which the banner then links to. */
  planPage: boolean;
  /** The same for the same banner all day, for putting it away. */
  key: string;
};

/** An organization as someone's sync has it, with their role in it. */
export type PlanBannerOrganization = {
  id: string;
  name: string;
  plan: KeykeeperPlan;
  isOwner: boolean;
  isAdmin: boolean;
};

/**
 * Whether someone has an organization's Plan page: its owners do, and whoever
 * manages its plan (for a client of an MSP, the MSP's admins), where plans
 * are enforced.
 */
export function organizationPlanPage(plan: KeykeeperPlan, isOwner: boolean): boolean {
  return plan.enforced && (isOwner || plan.canManage);
}

function keyOf(kind: KeykeeperPlanBannerKind, whose: PlanWhose): string {
  return whose.kind === "person" ? `${kind}:person` : `${kind}:${whose.kind}:${whose.id}`;
}

/** The banner one plan gets, if any. */
function bannerFor(
  plan: KeykeeperPlan,
  whose: PlanWhose,
  roles: { isOwner: boolean; isAdmin: boolean },
  planPage: boolean,
  now: Date,
): KeykeeperPlanBanner | null {
  if (!plan.enforced) {
    return null;
  }
  const banner = (kind: KeykeeperPlanBannerKind): KeykeeperPlanBanner => ({
    kind,
    whose,
    plan,
    planPage,
    key: keyOf(kind, whose),
  });
  const ownPool = plan.canManage && plan.coveredBy == null;
  switch (plan.state) {
    case "trial": {
      if (!ownPool || plan.freeUntil == null) {
        return null;
      }
      const left = Date.parse(plan.freeUntil) - now.getTime();
      return left >= 0 && left <= TRIAL_BANNER_DAYS * DAY ? banner("trialEnding") : null;
    }
    case "paymentDue":
      return ownPool && plan.until != null ? banner("paymentDue") : null;
    case "ended": {
      if (whose.kind === "person") {
        return null;
      }
      const everyone = whose.kind === "organization" && plan.ownersOnlyFrom != null;
      return everyone || roles.isOwner || roles.isAdmin ? banner("ended") : null;
    }
    default:
      return null;
  }
}

/**
 * The plan banners for someone in the web vault or the extension: their own
 * plan's, then each organization's, by name.
 */
export function planBanners(
  own: KeykeeperPlan,
  organizations: PlanBannerOrganization[],
  now: Date,
): KeykeeperPlanBanner[] {
  const banners: KeykeeperPlanBanner[] = [];
  const mine = bannerFor(own, { kind: "person" }, { isOwner: true, isAdmin: true }, true, now);
  if (mine != null) {
    banners.push(mine);
  }
  const byName = [...organizations].sort((a, b) => a.name.localeCompare(b.name));
  for (const org of byName) {
    const found = bannerFor(
      org.plan,
      { kind: "organization", id: org.id, name: org.name },
      org,
      organizationPlanPage(org.plan, org.isOwner),
      now,
    );
    if (found != null) {
      banners.push(found);
    }
  }
  return banners;
}

/**
 * The banner for an MSP's pool, for its admins in the MSP console, where its
 * Plan section is. It has no link: the section is on the same page.
 */
export function poolBanner(
  plan: KeykeeperPlan,
  msp: { id: string; name: string },
  now: Date,
): KeykeeperPlanBanner | null {
  return bannerFor(
    plan,
    { kind: "msp", id: msp.id, name: msp.name },
    { isOwner: plan.enforced && plan.canManage, isAdmin: plan.enforced && plan.canManage },
    false,
    now,
  );
}

/**
 * What a banner says, with, for Premium and Families, what happens to
 * two-step codes, which need Premium (DESIGN.md, "Plans and billing",
 * decision 2): they stop showing, and the keys stay.
 */
export function planBannerWords(
  banner: KeykeeperPlanBanner,
  t: Translate,
  date: DateInWords,
  now: Date = new Date(),
): string {
  const words = bannerWords(banner, t, date, now);
  const codes =
    banner.whose.kind === "person"
      ? "keykeeperPlanBannerCodesYou"
      : banner.whose.kind === "organization" && banner.plan.plan === "families"
        ? "keykeeperPlanBannerCodesMembers"
        : null;
  return codes == null ? words : `${words} ${t(codes)}`;
}

/**
 * Whether only an organization's own owners can open its shared items now,
 * as the server's date says. False where it doesn't say.
 */
export function ownersOnlyNow(plan: KeykeeperPlanEnforced, now: Date): boolean {
  return (
    plan.state === "ended" &&
    plan.ownersOnlyFrom != null &&
    Date.parse(plan.ownersOnlyFrom) <= now.getTime()
  );
}

/**
 * An ended plan's banner (DESIGN.md, "What happens when payment stops"):
 * before the date the server gives, when only an organization's own owners
 * will open its shared items; after it, that only they can, and whether the
 * person reading is one. A server that gives no date gets the words from
 * before there was one.
 */
function endedWords(
  plan: KeykeeperPlanEnforced,
  whose: PlanWhose,
  t: Translate,
  date: DateInWords,
  now: Date,
): string {
  const name = whose.kind === "person" ? "" : whose.name;
  if (plan.ownersOnlyFrom == null) {
    return t(
      whose.kind === "msp" ? "keykeeperPlanBannerPoolEnded" : "keykeeperPlanBannerEnded",
      name,
    );
  }
  const after = ownersOnlyNow(plan, now);
  const from = date(plan.ownersOnlyFrom);
  if (whose.kind === "msp") {
    return after
      ? t("keykeeperPlanBannerPoolOwnersOnly", name)
      : t("keykeeperPlanBannerPoolEndedOwnersOnlyFrom", name, from);
  }
  if (plan.coveredBy != null) {
    const msp = plan.coveredBy.name;
    if (!after) {
      return t("keykeeperPlanBannerClientEndedOwnersOnlyFrom", name, from, msp);
    }
    return t(
      plan.sharedItemsOpen
        ? "keykeeperPlanBannerClientOwnersOnlyYou"
        : "keykeeperPlanBannerClientOwnersOnly",
      name,
      msp,
    );
  }
  if (!after) {
    return t("keykeeperPlanBannerEndedOwnersOnlyFrom", name, from);
  }
  return t(
    plan.sharedItemsOpen ? "keykeeperPlanBannerOwnersOnlyYou" : "keykeeperPlanBannerOwnersOnly",
    name,
  );
}

/** The words of the banner before a trial, free time, or days paid by hand end. */
const TIME_ENDING = {
  trial: {
    person: "keykeeperPlanBannerTrialYou",
    organization: "keykeeperPlanBannerTrialOrganization",
    organizationOwnersOnly: "keykeeperPlanBannerTrialOrganizationOwnersOnly",
    pool: "keykeeperPlanBannerTrialPool",
    poolOwnersOnly: "keykeeperPlanBannerTrialPoolOwnersOnly",
  },
  offer: {
    person: "keykeeperPlanBannerFreeYou",
    organization: "keykeeperPlanBannerFreeOrganization",
    organizationOwnersOnly: "keykeeperPlanBannerFreeOrganizationOwnersOnly",
    pool: "keykeeperPlanBannerFreePool",
    poolOwnersOnly: "keykeeperPlanBannerFreePoolOwnersOnly",
  },
  paid: {
    person: "keykeeperPlanBannerPaidYou",
    organization: "keykeeperPlanBannerPaidOrganization",
    organizationOwnersOnly: "keykeeperPlanBannerPaidOrganizationOwnersOnly",
    pool: "keykeeperPlanBannerPaidPool",
    poolOwnersOnly: "keykeeperPlanBannerPaidPoolOwnersOnly",
  },
} as const;

function bannerWords(
  banner: KeykeeperPlanBanner,
  t: Translate,
  date: DateInWords,
  now: Date,
): string {
  const { plan, whose } = banner;
  const name = whose.kind === "person" ? "" : whose.name;
  switch (banner.kind) {
    case "trialEnding": {
      // A trial, free time (an offer), or days paid for by hand: never
      // called a trial when it wasn't one.
      const words =
        TIME_ENDING[
          plan.freeWhy === "offer" ? "offer" : plan.freeWhy === "paid" ? "paid" : "trial"
        ];
      const when = date(plan.freeUntil!);
      // When only its own owners would open its shared items, where the
      // server says.
      const ownersOnly = plan.ownersOnlyFrom == null ? null : date(plan.ownersOnlyFrom);
      switch (whose.kind) {
        case "person":
          return t(words.person, when);
        case "organization":
          return ownersOnly != null
            ? t(words.organizationOwnersOnly, name, when, ownersOnly)
            : t(words.organization, name, when);
        case "msp":
          return ownersOnly != null
            ? t(words.poolOwnersOnly, name, when, ownersOnly)
            : t(words.pool, name, when);
      }
      break;
    }
    case "paymentDue": {
      // A month we didn't charge says so, not that a payment didn't come.
      const notCharged =
        plan.paymentNote === "not_charged_card" || plan.paymentNote === "not_charged_bank_account"
          ? paymentNoteWords(plan, whose, t)
          : null;
      if (notCharged != null) {
        return plan.endsAt == null
          ? notCharged
          : `${notCharged} ${t("keykeeperPlanBannerEndsUnlessPaid", date(plan.endsAt))}`;
      }
      const until = date(plan.until!);
      if (whose.kind === "person") {
        return plan.endsAt == null
          ? t("keykeeperPlanBannerDueYou", until)
          : t("keykeeperPlanBannerDueYouEnds", until, date(plan.endsAt));
      }
      return plan.endsAt == null
        ? t("keykeeperPlanBannerDue", name, until)
        : t("keykeeperPlanBannerDueEnds", name, until, date(plan.endsAt));
    }
    case "ended":
      return endedWords(plan, whose, t, date, now);
  }
  return "";
}

/** The banners someone put away, and the day (in their time zone) they did. */
export const KEYKEEPER_PLAN_BANNERS_PUT_AWAY = new UserKeyDefinition<Record<string, string>>(
  KEYKEEPER_PLAN_DISK,
  "bannersPutAway",
  {
    deserializer: (value) => value ?? {},
    clearOn: ["logout"],
  },
);

/** The day in the person's own time zone, as `YYYY-MM-DD`. */
export function localDay(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Whether a banner was put away today. */
export function putAwayToday(
  putAway: Record<string, string> | null | undefined,
  key: string,
  now: Date,
): boolean {
  return putAway?.[key] === localDay(now);
}

/** The banners put away, with this one put away today, forgetting other days'. */
export function withPutAway(
  putAway: Record<string, string> | null | undefined,
  key: string,
  now: Date,
): Record<string, string> {
  const today = localDay(now);
  const kept = Object.entries(putAway ?? {}).filter(([, day]) => day === today);
  return { ...Object.fromEntries(kept), [key]: today };
}
