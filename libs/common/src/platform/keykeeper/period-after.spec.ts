import { periodAfter } from "./period-after";

describe("periodAfter", () => {
  it.each(["Acme Dental", "St. Mary", "Harbor Print Co.)", ""])(
    "gives the period of a sentence that ends in %p",
    (text) => {
      expect(periodAfter(text)).toBe(".");
    },
  );

  it.each(["Harbor Print Co.", "Sam Hill Jr.", "Yes!", "Which one?"])(
    "gives none after %p, which ends the sentence itself",
    (text) => {
      expect(periodAfter(text)).toBe("");
    },
  );
});
