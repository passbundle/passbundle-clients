// Keykeeper: a login picked on a one-time code box (DESIGN.md, "One-time
// codes never become passwords"). Someone on a two-step page sees the menu
// pop up on the code box and picks their login from it. Upstream then fills
// the login as it would from any of its fields: the password into a masked
// code box its words don't catch, and, beside a password, the username and
// password again, over what was typed there. Ours fills the login's current
// one-time code in the box, where the login has a key, and nothing else
// anywhere. So do the keyboard shortcut with the cursor in the box, and the
// right-click menu's Autofill opened on it.
//
// A box is a code by its autocomplete hint ("one-time-code"), by upstream's
// own words for codes ("verification code", "2FA", an "otp" id), or, masked,
// by what the page calls it (one-time-code-fields.ts) with nothing saying
// password or PIN. Masked ones are never a password field for filling,
// as they never were for saving, and get the logins' codes in their menu
// as text ones always did.
//
// Only types and plain constants are imported, so the content script can use it too.

import type AutofillField from "../models/autofill-field";
import type AutofillPageDetails from "../models/autofill-page-details";
import type { PageDetail } from "../services/abstractions/autofill.service";
import { AutoFillConstants } from "../services/autofill-constants";
import { fieldContainsKeyword, KeywordMatchMode } from "../utils/qualification";

import { isOneTimeCodeField } from "./one-time-code-fields";

/** The kinds of field a code is typed into. */
const TYPED_INTO = new Set(["text", "tel", "number", "password"]);

/** Autocomplete words that say a field is something other than a code. */
const SOMETHING_ELSE =
  /^(?:username|email|current-password|new-password|cc-|postal-code|street-address|address-|tel|name$|given-name|additional-name|family-name|bday)/;

/** The field's autocomplete words, in lower case. */
function hintsOf(field: AutofillField): string[] {
  return typeof field.autoCompleteType === "string"
    ? field.autoCompleteType.toLowerCase().split(/\s+/).filter(Boolean)
    : [];
}

/** True when the field is a box for a one-time code (see above). */
export function isCodeField(field: AutofillField): boolean {
  if (typeof field.type !== "string" || !TYPED_INTO.has(field.type)) {
    return false;
  }
  const hints = hintsOf(field);
  if (hints.includes("one-time-code")) {
    return true;
  }
  if (hints.some((hint) => SOMETHING_ELSE.test(hint))) {
    return false;
  }
  // A recovery code is typed once, by hand: never a login's code.
  if (fieldContainsKeyword(field, AutoFillConstants.RecoveryCodeFieldNames)) {
    return false;
  }
  return (
    fieldContainsKeyword(field, AutoFillConstants.TotpFieldNames) ||
    fieldContainsKeyword(
      field,
      AutoFillConstants.AbbreviatedTotpFieldNames,
      KeywordMatchMode.MatchesToken,
    ) ||
    (field.type === "password" && isOneTimeCodeField(field))
  );
}

/** True when the field is a code box masked like a password. */
export function isMaskedCodeField(field: AutofillField): boolean {
  return field.type === "password" && isCodeField(field);
}

/** Where a fill started from a code box: its frame, and the box. */
export type CodeFieldStart = { frameId: number; opid: string };

/** How a fill the person started began, when it wasn't the menu inside a field. */
export type StartedFrom = "keyboard" | "rightClick";

/**
 * The code box a login fill started from, if it started from one: the field
 * whose menu it was picked in, the field the right-click menu was opened on,
 * or, for the keyboard shortcut, the field the cursor is in. Undefined for
 * any other fill, which goes on as upstream's.
 */
export function codeFieldStart(options: {
  pageDetails: Pick<PageDetail, "frameId" | "details">[];
  focusedFieldOpid?: string;
  keykeeperStartFrameId?: number;
  keykeeperStartedFrom?: StartedFrom;
}): CodeFieldStart | undefined {
  const { pageDetails, focusedFieldOpid, keykeeperStartFrameId } = options;
  const detailsIn = (frameId: number | undefined) =>
    frameId == null ? undefined : pageDetails.find((pd) => pd.frameId === frameId)?.details;
  const codeBox = (
    frameId: number | undefined,
    opid: string | undefined,
  ): CodeFieldStart | undefined => {
    if (frameId == null || opid == null) {
      return undefined;
    }
    const field = detailsIn(frameId)?.fields?.find((f) => f.opid === opid);
    return field != null && isCodeField(field) ? { frameId, opid } : undefined;
  };

  // The menu inside a field: that field, in the frame the menu is in.
  if (focusedFieldOpid != null) {
    return codeBox(keykeeperStartFrameId, focusedFieldOpid);
  }
  if (options.keykeeperStartedFrom === "rightClick") {
    return codeBox(
      keykeeperStartFrameId,
      detailsIn(keykeeperStartFrameId)?.keykeeperRightClickedOpid,
    );
  }
  if (options.keykeeperStartedFrom === "keyboard") {
    for (const pd of pageDetails) {
      const found = codeBox(pd.frameId, pd.details?.keykeeperFocusedOpid);
      if (found != null) {
        return found;
      }
    }
  }
  return undefined;
}

/** The form a field is in; fields without one are all in the page's. */
const formOf = (field: AutofillField) => field.form ?? null;

/**
 * The boxes a code goes into from this one: the box itself, or, for a code
 * split one digit to a box, every one-character box in its form, in order.
 */
function codeBoxes(box: AutofillField, fields: AutofillField[]): AutofillField[] {
  if (box.maxLength !== 1) {
    return [box];
  }
  const digits = fields
    .filter(
      (field) =>
        field.maxLength === 1 &&
        field.viewable === true &&
        formOf(field) === formOf(box) &&
        typeof field.type === "string" &&
        TYPED_INTO.has(field.type),
    )
    .sort((a, b) => a.elementNumber - b.elementNumber);
  return digits.includes(box) ? digits : [box];
}

/** The page as a pick on a code box sees it: only the box, or the boxes of a split code. */
export function codeFieldDetails<T extends Pick<AutofillPageDetails, "fields">>(
  details: T,
  opid: string,
): T {
  const box = details.fields.find((field) => field.opid === opid);
  return { ...details, fields: box != null ? codeBoxes(box, details.fields) : [] };
}

/**
 * Fills a login's current code into the box it was picked on (or a digit
 * into each box of a split code), past any box something else already
 * filled. Nothing at all without a code.
 */
export function fillCode(
  fields: AutofillField[],
  opid: string,
  code: string | null | undefined,
  filled: Record<string, AutofillField>,
  fill: (field: AutofillField, value: string) => void,
): void {
  const box = fields.find((field) => field.opid === opid);
  if (box == null || !code) {
    return;
  }
  const open = (field: AutofillField) =>
    field.opid != null &&
    !Object.prototype.hasOwnProperty.call(filled, field.opid) &&
    field.disabled !== true &&
    field.readonly !== true;
  const put = (field: AutofillField, value: string) => {
    filled[field.opid] = field;
    fill(field, value);
  };
  const boxes = fields.filter(open);
  if (boxes.length > 1 && boxes.length === code.length) {
    boxes.forEach((field, i) => put(field, code.charAt(i)));
    return;
  }
  if (open(box)) {
    put(box, code);
  }
}

/** The element the cursor is in, inside open shadow roots too. */
function deepActiveElement(doc: Document): Element | null {
  let active = doc.activeElement;
  for (
    let inner = active?.shadowRoot?.activeElement;
    inner != null;
    inner = inner.shadowRoot?.activeElement
  ) {
    active = inner;
  }
  return active;
}

/**
 * The page details, with the field the cursor is in (when the page has the
 * focus) and the field last right-clicked, by the ids the details give
 * them. The same details when neither is one of its fields.
 */
export function withFieldsInUse(
  pageDetails: AutofillPageDetails,
  rightClicked: Element | null,
  doc: Document = document,
): AutofillPageDetails {
  if (pageDetails == null || !Array.isArray(pageDetails.fields)) {
    return pageDetails;
  }
  const opids = new Set(pageDetails.fields.map((field) => field.opid));
  const opidOf = (element: Element | null | undefined) => {
    const opid = element != null ? (element as Element & { opid?: unknown }).opid : undefined;
    return typeof opid === "string" && opids.has(opid) ? opid : undefined;
  };
  const focused = doc.hasFocus() ? opidOf(deepActiveElement(doc)) : undefined;
  const clicked = opidOf(rightClicked);
  if (focused == null && clicked == null) {
    return pageDetails;
  }
  return {
    ...pageDetails,
    ...(focused != null ? { keykeeperFocusedOpid: focused } : {}),
    ...(clicked != null ? { keykeeperRightClickedOpid: clicked } : {}),
  };
}
