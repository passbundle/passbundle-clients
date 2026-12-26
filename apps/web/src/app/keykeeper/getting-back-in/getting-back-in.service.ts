// Keykeeper: server requests and formatting for Settings, Security, "Getting back in"
// (DESIGN.md, "The recovery code (D47.1)", "Waits", "Strict: no way back (D54)").

import { inject, Injectable } from "@angular/core";

import { keykeeperRecoveryWhen } from "@bitwarden/auth/angular";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { keykeeperParseServerDate } from "@bitwarden/common/auth/keykeeper/recovery-request";
import {
  keykeeperCancelRecoveryRequest,
  KeykeeperCanceledRecovery,
  keykeeperListWaitingRecoveries,
  KeykeeperWaitingRecoveryList,
} from "@bitwarden/common/auth/keykeeper/recovery-waiting";
import { plainErrorMessage } from "@bitwarden/common/platform/keykeeper/plain-errors";

import {
  extractWebAuthnRequestOptions,
  serializeWebAuthnAssertion,
  serverRefusalMessage,
  toPublicKeyRequestOptions,
} from "../webauthn-assertion";

/** Standard wait choices offered by the selects, in whole hours (None to 90 days). */
export const KEYKEEPER_WAIT_OPTIONS = [0, 1, 24, 72, 168, 336, 720, 2160] as const;

export const KeykeeperStrictPolicy = Object.freeze({
  Members: "members",
  On: "on",
  Off: "off",
} as const);
export type KeykeeperStrictPolicy =
  (typeof KeykeeperStrictPolicy)[keyof typeof KeykeeperStrictPolicy];

export type KeykeeperRecoveryTurningOff = {
  id: string;
  endsAt: string;
  mayCancel: boolean;
};

export type KeykeeperRecoveryWaitLowering = {
  hours: number;
  takesEffect: string;
};

export type KeykeeperRecoveryWaitSetting = {
  hours: number;
  lowered: KeykeeperRecoveryWaitLowering | null;
};

/**
 * An organization's own owner waits at least this long for a lost second step
 * while these require two-step login of them, whatever they set.
 */
export type KeykeeperRecoveryWaitAtLeast = {
  hours: number;
  requiredBy: string[];
};

export type KeykeeperRecoverySettings = {
  code: { createdAt: string } | null;
  waits: {
    code: KeykeeperRecoveryWaitSetting;
    secondStep: KeykeeperRecoveryWaitSetting & { atLeast?: KeykeeperRecoveryWaitAtLeast };
  };
  strict: {
    on: boolean;
    passkeyOnly: boolean;
    turningOff: KeykeeperRecoveryTurningOff | null;
    passkeyOnlyTurningOff: KeykeeperRecoveryTurningOff | null;
    policy: KeykeeperStrictPolicy;
    organization: string | null;
  };
  sendsEmail: boolean;
};

export type TranslateFn = (key: string, ...args: string[]) => string;

function parseTurningOff(raw: unknown): KeykeeperRecoveryTurningOff | null {
  if (raw == null || typeof raw !== "object") {
    return null;
  }
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || typeof r.endsAt !== "string") {
    return null;
  }
  return {
    id: r.id,
    endsAt: r.endsAt,
    mayCancel: r.mayCancel !== false,
  };
}

function parseWaitSetting(raw: unknown, fallbackHours: number): KeykeeperRecoveryWaitSetting {
  if (raw == null || typeof raw !== "object") {
    return { hours: fallbackHours, lowered: null };
  }
  const r = raw as Record<string, unknown>;
  const hours = typeof r.hours === "number" ? r.hours : fallbackHours;
  let lowered: KeykeeperRecoveryWaitLowering | null = null;
  if (r.lowered != null && typeof r.lowered === "object") {
    const l = r.lowered as Record<string, unknown>;
    if (typeof l.hours === "number" && typeof l.takesEffect === "string") {
      lowered = { hours: l.hours, takesEffect: l.takesEffect };
    }
  }
  return { hours, lowered };
}

function parseAtLeast(raw: unknown): KeykeeperRecoveryWaitAtLeast | null {
  const atLeast = (raw as { atLeast?: unknown } | null | undefined)?.atLeast;
  if (atLeast == null || typeof atLeast !== "object") {
    return null;
  }
  const { hours, requiredBy } = atLeast as Record<string, unknown>;
  const names = Array.isArray(requiredBy)
    ? requiredBy.filter((name): name is string => typeof name === "string" && name.trim() !== "")
    : [];
  return typeof hours === "number" && names.length > 0 ? { hours, requiredBy: names } : null;
}

/** "While Acme Dental requires two-step login of you, this is at least 7 days." */
export function formatWaitAtLeast(
  atLeast: KeykeeperRecoveryWaitAtLeast,
  t: TranslateFn,
  locale?: string,
): string {
  const names = new Intl.ListFormat(locale || "en", { style: "long", type: "conjunction" }).format(
    atLeast.requiredBy,
  );
  return t(
    atLeast.requiredBy.length === 1
      ? "keykeeperGettingBackInAtLeastOne"
      : "keykeeperGettingBackInAtLeastMany",
    names,
    String(Math.round(atLeast.hours / 24)),
  );
}

function parsePolicy(raw: unknown): KeykeeperStrictPolicy {
  if (raw === KeykeeperStrictPolicy.On || raw === KeykeeperStrictPolicy.Off) {
    return raw;
  }
  return KeykeeperStrictPolicy.Members;
}

/** Normalizes a Settings object returned by `/api/keykeeper/recovery*`. */
export function parseRecoverySettings(raw: unknown): KeykeeperRecoverySettings {
  const r = (raw != null && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const rawCode =
    r.code != null && typeof r.code === "object" ? (r.code as Record<string, unknown>) : null;
  const code =
    rawCode != null && typeof rawCode.createdAt === "string"
      ? { createdAt: rawCode.createdAt }
      : null;

  const rawWaits =
    r.waits != null && typeof r.waits === "object" ? (r.waits as Record<string, unknown>) : {};
  const rawStrict =
    r.strict != null && typeof r.strict === "object" ? (r.strict as Record<string, unknown>) : {};

  const atLeast = parseAtLeast(rawWaits.secondStep);

  return {
    code,
    waits: {
      code: parseWaitSetting(rawWaits.code, 72),
      secondStep: {
        ...parseWaitSetting(rawWaits.secondStep, 168),
        ...(atLeast != null ? { atLeast } : {}),
      },
    },
    strict: {
      on: rawStrict.on === true,
      passkeyOnly: rawStrict.passkeyOnly === true,
      turningOff: parseTurningOff(rawStrict.turningOff),
      passkeyOnlyTurningOff: parseTurningOff(rawStrict.passkeyOnlyTurningOff),
      policy: parsePolicy(rawStrict.policy),
      organization:
        typeof rawStrict.organization === "string" && rawStrict.organization !== ""
          ? rawStrict.organization
          : null,
    },
    sendsEmail: r.sendsEmail !== false,
  };
}

/** Formats `code.createdAt` (RFC 3339) in the person's locale, e.g. "December 22, 2026". */
export function formatRecoveryCodeDate(
  createdAt: string | null | undefined,
  locale?: string,
  timeZone?: string,
): string {
  const at = keykeeperParseServerDate(createdAt);
  if (at == null) {
    return "";
  }
  const options: Intl.DateTimeFormatOptions = {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone,
  };
  try {
    return new Intl.DateTimeFormat(locale, options).format(at);
  } catch {
    return new Intl.DateTimeFormat(undefined, options).format(at);
  }
}

/** Formats a wait duration in hours, using the screen's label or "<n> hours" for a custom server value. */
export function formatWaitDuration(hours: number, t: TranslateFn, inline = false): string {
  switch (hours) {
    case 0:
      return t(inline ? "keykeeperGettingBackInWaitNoneInline" : "keykeeperGettingBackInWaitNone");
    case 1:
      return t("keykeeperGettingBackInWait1Hour");
    case 24:
      return t("keykeeperGettingBackInWait24Hours");
    case 72:
      return t("keykeeperGettingBackInWait3Days");
    case 168:
      return t("keykeeperGettingBackInWait7Days");
    case 336:
      return t("keykeeperGettingBackInWait14Days");
    case 720:
      return t("keykeeperGettingBackInWait30Days");
    case 2160:
      return t("keykeeperGettingBackInWait90Days");
    default:
      return t("keykeeperGettingBackInWaitHours", String(hours));
  }
}

/** Formats an in-flight wait lowering, e.g. "3 days, then none from December 18". */
export function formatWaitLowering(
  setting: KeykeeperRecoveryWaitSetting,
  t: TranslateFn,
  locale?: string,
  timeZone?: string,
): string | null {
  if (setting.lowered == null) {
    return null;
  }
  const when = keykeeperRecoveryWhen(setting.lowered.takesEffect, locale, timeZone);
  if (when == null) {
    return null;
  }
  return t(
    "keykeeperGettingBackInWaitLowering",
    formatWaitDuration(setting.hours, t, false),
    formatWaitDuration(setting.lowered.hours, t, true),
    when.date,
  );
}

/** Formats a Strict or passkey-only turn-off schedule, e.g. "Strict turns off on December 29 at 10:41.". */
export function formatTurningOffSentence(
  kind: "strict" | "passkeyOnly",
  turningOff: KeykeeperRecoveryTurningOff | null,
  t: TranslateFn,
  locale?: string,
  timeZone?: string,
): string | null {
  if (turningOff == null) {
    return null;
  }
  const when = keykeeperRecoveryWhen(turningOff.endsAt, locale, timeZone);
  if (when == null) {
    return null;
  }
  const key =
    kind === "strict"
      ? "keykeeperGettingBackInStrictTurningOff"
      : "keykeeperGettingBackInPasskeyOnlyTurningOff";
  return t(key, when.date, when.time);
}

/** Returns the server's own refusal sentence, falling back to `plainErrorMessage` for transport or unknown errors. */
export function keykeeperSettingsErrorMessage(e: unknown): string {
  return serverRefusalMessage(e) ?? plainErrorMessage(e);
}

@Injectable({ providedIn: "root" })
export class KeykeeperGettingBackInService {
  private readonly apiService = inject(ApiService);

  async getSettings(): Promise<KeykeeperRecoverySettings> {
    const response = await this.apiService.send("GET", "/keykeeper/recovery", null, true, true);
    return parseRecoverySettings(response);
  }

  async saveCodeWait(
    masterPasswordHash: string,
    hours: number,
  ): Promise<KeykeeperRecoverySettings> {
    const response = await this.apiService.send(
      "PUT",
      "/keykeeper/recovery/waits",
      { masterPasswordHash, code: hours },
      true,
      true,
    );
    return parseRecoverySettings(response);
  }

  async saveSecondStepWait(
    masterPasswordHash: string,
    hours: number,
  ): Promise<KeykeeperRecoverySettings> {
    const response = await this.apiService.send(
      "PUT",
      "/keykeeper/recovery/waits",
      { masterPasswordHash, secondStep: hours },
      true,
      true,
    );
    return parseRecoverySettings(response);
  }

  async saveRecoveryCode(
    masterPasswordHash: string,
    recoveryCodeProofHash: string,
    recoveryCodeWrap: string,
  ): Promise<KeykeeperRecoverySettings> {
    const response = await this.apiService.send(
      "POST",
      "/keykeeper/recovery/code",
      { masterPasswordHash, recoveryCodeProofHash, recoveryCodeWrap },
      true,
      true,
    );
    return parseRecoverySettings(response);
  }

  async turnOffRecoveryCode(masterPasswordHash: string): Promise<KeykeeperRecoverySettings> {
    const response = await this.apiService.send(
      "DELETE",
      "/keykeeper/recovery/code",
      { masterPasswordHash },
      true,
      true,
    );
    return parseRecoverySettings(response);
  }

  async turnOnStrict(masterPasswordHash: string): Promise<KeykeeperRecoverySettings> {
    const response = await this.apiService.send(
      "PUT",
      "/keykeeper/recovery/strict",
      { masterPasswordHash, passkeyOnly: false },
      true,
      true,
    );
    return parseRecoverySettings(response);
  }

  async turnOnPasskeyOnly(
    masterPasswordHash: string,
    noKeyMessage: string,
  ): Promise<KeykeeperRecoverySettings> {
    let webAuthnOptions: Record<string, unknown> | null = null;
    try {
      const firstResponse = await this.apiService.send(
        "PUT",
        "/keykeeper/recovery/strict",
        { masterPasswordHash, passkeyOnly: true },
        true,
        true,
      );
      return parseRecoverySettings(firstResponse);
    } catch (firstError) {
      webAuthnOptions = extractWebAuthnRequestOptions(firstError);
      if (webAuthnOptions == null) {
        throw firstError;
      }
    }

    if (typeof navigator === "undefined" || navigator.credentials?.get == null) {
      throw new Error(noKeyMessage);
    }
    const publicKey = toPublicKeyRequestOptions(webAuthnOptions);
    const asserted = (await navigator.credentials.get({ publicKey })) as PublicKeyCredential | null;
    if (asserted == null) {
      throw new Error(noKeyMessage);
    }
    const twoFactorToken = serializeWebAuthnAssertion(asserted);
    const secondResponse = await this.apiService.send(
      "PUT",
      "/keykeeper/recovery/strict",
      { masterPasswordHash, passkeyOnly: true, twoFactorToken },
      true,
      true,
    );
    return parseRecoverySettings(secondResponse);
  }

  async turnOffStrict(
    masterPasswordHash: string,
    passkeyOnly = false,
  ): Promise<KeykeeperRecoverySettings> {
    const response = await this.apiService.send(
      "POST",
      "/keykeeper/recovery/strict/off",
      { masterPasswordHash, passkeyOnly },
      true,
      true,
    );
    return parseRecoverySettings(response);
  }

  async cancelRequest(id: string): Promise<KeykeeperRecoverySettings> {
    const response = (await this.apiService.send(
      "POST",
      `/keykeeper/recovery/requests/${encodeURIComponent(id)}/cancel`,
      null,
      true,
      true,
    )) as Record<string, unknown> | null;
    if (
      response != null &&
      (response.object === "keykeeperRecovery" ||
        (response.waits != null && response.strict != null))
    ) {
      return parseRecoverySettings(response);
    }
    return await this.getSettings();
  }

  async getWaiting(): Promise<KeykeeperWaitingRecoveryList> {
    return await keykeeperListWaitingRecoveries(this.apiService);
  }

  async cancelWaitingRequest(id: string): Promise<KeykeeperCanceledRecovery> {
    return await keykeeperCancelRecoveryRequest(this.apiService, id);
  }
}
