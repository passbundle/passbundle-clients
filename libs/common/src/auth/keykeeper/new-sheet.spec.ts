import { ErrorResponse } from "../../models/response/error.response";

import {
  keykeeperNewSheetSentence,
  keykeeperNewSheetSurelyNotSaved,
  keykeeperWithNewSheetSentence,
} from "./new-sheet";

const t = (key: string) => key;

function answered(status: number) {
  const message = "The server's sentence.";
  return new ErrorResponse(
    { message, errorModel: { message, object: "error" }, object: "error" },
    status,
  );
}

describe("what a device says about a new recovery code's sheet that may not be saved", () => {
  it("is sure nothing was saved when nothing was sent", () => {
    expect(keykeeperNewSheetSurelyNotSaved(new TypeError("Failed to fetch"), false)).toBe(true);
    expect(keykeeperNewSheetSurelyNotSaved(new Error("anything"), false)).toBe(true);
  });

  it.each([400, 401, 404, 429])("is sure nothing was saved after a %i refusal", (status) => {
    expect(keykeeperNewSheetSurelyNotSaved(answered(status), true)).toBe(true);
  });

  it.each([
    ["a 500", answered(500)],
    ["a 502", answered(502)],
    ["no answer", new TypeError("Failed to fetch")],
    ["an error after the answer", new Error("couldn't read it")],
  ])("can't tell after %s", (_, e) => {
    expect(keykeeperNewSheetSurelyNotSaved(e, true)).toBe(false);
  });

  it("picks the sentence for the path and for what's known", () => {
    expect(keykeeperNewSheetSentence(answered(400), { path: "code", sent: true }, t)).toBe(
      "keykeeperNewCodeNotSaved",
    );
    expect(keykeeperNewSheetSentence(answered(503), { path: "code", sent: true }, t)).toBe(
      "keykeeperNewCodeMaybeSaved",
    );
    expect(keykeeperNewSheetSentence(answered(400), { path: "key-change", sent: true }, t)).toBe(
      "keykeeperNewSheetNotSaved",
    );
    expect(
      keykeeperNewSheetSentence(new TypeError("x"), { path: "key-change", sent: true }, t),
    ).toBe("keykeeperNewSheetMaybeSaved");
    expect(
      keykeeperNewSheetSentence(new TypeError("x"), { path: "key-change", sent: false }, t),
    ).toBe("keykeeperNewSheetNotSaved");
  });

  it("puts the sheets' sentence after the error's own", () => {
    expect(keykeeperWithNewSheetSentence("It was refused.", "Keep it.")).toBe(
      "It was refused. Keep it.",
    );
    expect(keykeeperWithNewSheetSentence("  ", "Keep it.")).toBe("Keep it.");
  });
});
