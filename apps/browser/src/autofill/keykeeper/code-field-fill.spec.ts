import AutofillField from "../models/autofill-field";
import AutofillPageDetails from "../models/autofill-page-details";

import {
  codeFieldDetails,
  codeFieldStart,
  fillCode,
  isCodeField,
  isMaskedCodeField,
  withFieldsInUse,
} from "./code-field-fill";

/** A field with nothing said about it but what a test gives. */
function field(described: Partial<AutofillField>): AutofillField {
  return {
    opid: "f",
    elementNumber: 0,
    viewable: true,
    type: "text",
    form: "__form__0",
    ...described,
  } as AutofillField;
}

const masked = (described: Partial<AutofillField>) => field({ type: "password", ...described });

/** A frame's page details, with these fields. */
function frame(
  frameId: number,
  fields: AutofillField[],
  more: Partial<AutofillPageDetails> = {},
): { frameId: number; details: AutofillPageDetails } {
  return {
    frameId,
    details: {
      title: "Sign in",
      url: "https://login.example.test/sign-in",
      documentUrl: "https://login.example.test/sign-in",
      forms: {},
      fields,
      collectedTimestamp: 0,
      ...more,
    },
  };
}

const username = () => field({ opid: "username", "label-tag": "Username", elementNumber: 0 });
const password = () => masked({ opid: "password", "label-tag": "Password", elementNumber: 1 });
const tagged = () =>
  field({
    opid: "code",
    "label-tag": "Verification code",
    autoCompleteType: "one-time-code",
    maxLength: 6,
    elementNumber: 2,
  });

describe("isCodeField", () => {
  it.each([
    ["a box tagged as a one-time code", tagged()],
    ["a masked box tagged as one", masked({ autoCompleteType: "one-time-code" })],
    ["a box upstream's words call a code", field({ "label-tag": "Two-factor code" })],
    ["a box with an otp id", field({ htmlID: "otp", htmlName: "otp" })],
    ["a masked verification code", masked({ htmlID: "otp", "label-tag": "Verification code" })],
    [
      "a masked box known only by its label",
      masked({ "label-tag": "Enter the 6-digit code we sent you" }),
    ],
    [
      "a masked box called Verification, 6 characters long",
      masked({ "label-tag": "Verification", maxLength: 6 }),
    ],
    ["a masked login code", masked({ placeholder: "Login code" })],
  ])("is true for %s", (_, described) => {
    expect(isCodeField(described)).toBe(true);
  });

  it.each([
    ["a username", username()],
    ["a password", password()],
    ["a PIN", masked({ "label-tag": "PIN", inputMode: "numeric", maxLength: 4 })],
    ["a passcode", masked({ "label-tag": "Passcode" })],
    ["a recovery code", field({ "label-tag": "Recovery code", htmlID: "recovery_code" })],
    ["a card's security code", field({ "label-tag": "Security code", autoCompleteType: "cc-csc" })],
    ["a ZIP code", field({ "label-tag": "ZIP code", autoCompleteType: "postal-code" })],
    ["a box called only Code, not masked", field({ "label-tag": "Code", htmlID: "code" })],
    [
      "a box the site marks as a password",
      masked({ htmlName: "otp", autoCompleteType: "current-password" }),
    ],
    [
      "a masked box called Verification, of any length",
      masked({ "label-tag": "Verification", maxLength: 999 }),
    ],
    ["a list", field({ type: "select-one", "label-tag": "Verification code" })],
  ])("is false for %s", (_, described) => {
    expect(isCodeField(described)).toBe(false);
  });

  it("calls only masked ones masked", () => {
    expect(isMaskedCodeField(masked({ htmlID: "otp" }))).toBe(true);
    expect(isMaskedCodeField(field({ htmlID: "otp" }))).toBe(false);
    expect(isMaskedCodeField(password())).toBe(false);
  });
});

describe("codeFieldStart", () => {
  const signIn = () => [username(), password(), tagged()];

  it("is the box a login was picked on in the menu inside it, in the menu's frame", () => {
    expect(
      codeFieldStart({
        pageDetails: [frame(0, signIn())],
        focusedFieldOpid: "code",
        keykeeperStartFrameId: 0,
      }),
    ).toEqual({ frameId: 0, opid: "code" });
  });

  it("is nothing for a pick in the menu inside any other field", () => {
    for (const opid of ["username", "password"]) {
      expect(
        codeFieldStart({
          pageDetails: [frame(0, signIn())],
          focusedFieldOpid: opid,
          keykeeperStartFrameId: 0,
        }),
      ).toBeUndefined();
    }
  });

  it("looks for the menu's field only in the menu's frame", () => {
    // Another frame's ids can be the same as this one's.
    expect(
      codeFieldStart({
        pageDetails: [
          frame(0, [username()]),
          frame(3, [field({ opid: "username", htmlID: "otp" })]),
        ],
        focusedFieldOpid: "username",
        keykeeperStartFrameId: 0,
      }),
    ).toBeUndefined();
    expect(
      codeFieldStart({
        pageDetails: [frame(0, signIn())],
        focusedFieldOpid: "code",
      }),
    ).toBeUndefined();
  });

  it("is the box the right-click menu was opened on, in its frame", () => {
    const pageDetails = [
      frame(0, signIn(), { keykeeperRightClickedOpid: "code" }),
      frame(2, [tagged()], { keykeeperRightClickedOpid: "code" }),
    ];
    expect(
      codeFieldStart({ pageDetails, keykeeperStartFrameId: 2, keykeeperStartedFrom: "rightClick" }),
    ).toEqual({ frameId: 2, opid: "code" });
    expect(
      codeFieldStart({
        pageDetails: [frame(0, signIn(), { keykeeperRightClickedOpid: "password" })],
        keykeeperStartFrameId: 0,
        keykeeperStartedFrom: "rightClick",
      }),
    ).toBeUndefined();
  });

  it("is the box the cursor is in, for the keyboard shortcut", () => {
    expect(
      codeFieldStart({
        pageDetails: [frame(0, signIn()), frame(4, [tagged()], { keykeeperFocusedOpid: "code" })],
        keykeeperStartedFrom: "keyboard",
      }),
    ).toEqual({ frameId: 4, opid: "code" });
    expect(
      codeFieldStart({
        pageDetails: [frame(0, signIn(), { keykeeperFocusedOpid: "username" })],
        keykeeperStartedFrom: "keyboard",
      }),
    ).toBeUndefined();
  });

  it("is nothing for a fill that says nothing of where it started, as from the popup", () => {
    expect(
      codeFieldStart({
        pageDetails: [
          frame(0, signIn(), { keykeeperFocusedOpid: "code", keykeeperRightClickedOpid: "code" }),
        ],
        keykeeperStartFrameId: 0,
      }),
    ).toBeUndefined();
  });
});

describe("codeFieldDetails and fillCode", () => {
  const digits = () =>
    [1, 2, 3, 4, 5, 6].map((n) =>
      field({
        opid: `d${n}`,
        elementNumber: n,
        maxLength: 1,
        inputMode: "numeric",
        autoCompleteType: n === 1 ? "one-time-code" : "off",
      }),
    );

  /** What a pick on the box fills, field by field. */
  function fills(
    fields: AutofillField[],
    opid: string,
    code: string | undefined,
    filled: Record<string, AutofillField> = {},
  ) {
    const details = codeFieldDetails({ fields }, opid);
    const values: Record<string, string> = {};
    fillCode(details.fields, opid, code, filled, (f, value) => {
      values[f.opid] = value;
    });
    return values;
  }

  it("fills the code into the box alone, never the fields beside it", () => {
    const signIn = [username(), password(), tagged()];
    expect(codeFieldDetails({ fields: signIn }, "code").fields).toEqual([tagged()]);
    expect(fills([username(), password(), tagged()], "code", "123456")).toEqual({
      code: "123456",
    });
  });

  it("fills nothing at all without a code", () => {
    expect(fills([username(), password(), tagged()], "code", undefined)).toEqual({});
    expect(fills([username(), password(), tagged()], "code", "")).toEqual({});
  });

  it("fills a digit into each box of a code split one digit to a box", () => {
    expect(fills([username(), ...digits()], "d1", "123456")).toEqual({
      d1: "1",
      d2: "2",
      d3: "3",
      d4: "4",
      d5: "5",
      d6: "6",
    });
  });

  it("leaves a box something else filled, or one that can't be typed into", () => {
    const box = tagged();
    expect(fills([box], "code", "123456", { code: box })).toEqual({});
    expect(fills([{ ...tagged(), readonly: true }], "code", "123456")).toEqual({});
  });

  it("fills nothing when the box isn't on the page any more", () => {
    expect(codeFieldDetails({ fields: [username(), password()] }, "code").fields).toEqual([]);
    expect(fills([username(), password()], "code", "123456")).toEqual({});
  });
});

describe("withFieldsInUse", () => {
  let box: HTMLInputElement & { opid?: string };
  let other: HTMLInputElement & { opid?: string };
  const details = () => frame(0, [username(), tagged()]).details;

  beforeEach(() => {
    document.body.innerHTML = `<input id="username" /><input id="code" />`;
    box = document.getElementById("code") as HTMLInputElement & { opid?: string };
    other = document.getElementById("username") as HTMLInputElement & { opid?: string };
    box.opid = "code";
    other.opid = "username";
    jest.spyOn(document, "hasFocus").mockReturnValue(true);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    document.body.innerHTML = "";
  });

  it("names the field the cursor is in", () => {
    box.focus();
    expect(withFieldsInUse(details(), null).keykeeperFocusedOpid).toBe("code");
  });

  it("names the field last right-clicked", () => {
    const found = withFieldsInUse(details(), box);
    expect(found.keykeeperRightClickedOpid).toBe("code");
    expect(found.keykeeperFocusedOpid).toBeUndefined();
  });

  it("names no field the cursor is in while the page doesn't have the focus", () => {
    box.focus();
    jest.spyOn(document, "hasFocus").mockReturnValue(false);
    expect(withFieldsInUse(details(), null).keykeeperFocusedOpid).toBeUndefined();
  });

  it("gives the same details when neither is one of its fields", () => {
    const same = details();
    box.opid = "not-collected";
    box.focus();
    expect(withFieldsInUse(same, document.body)).toBe(same);
  });
});
