import { TranslationService } from "./translation.service";

const placeholders = {
  a: { content: "$1" },
  b: { content: "$2" },
  c: { content: "$3" },
};
const messages: Record<string, { message: string; placeholders: typeof placeholders }> = {
  end: { message: "You joined $A$.", placeholders },
  first: { message: "You joined $A$. It's open.", placeholders },
  middle: { message: "You joined $A$ today.", placeholders },
  ellipsis: { message: "Joining $A$…", placeholders },
  threeDots: { message: "Joining $A$...", placeholders },
  noPeriod: { message: "Joined $A$", placeholders },
  two: { message: "$A$ now manages $B$.", placeholders },
  twoEnds: { message: "You left $A$. You joined $B$.", placeholders },
  twice: { message: "You joined $A$. Open $A$.", placeholders },
  three: { message: "$C$ moved $A$ to $B$.", placeholders },
};

class TestTranslationService extends TranslationService {
  translationLocale = "en";
}

describe("TranslationService.translate", () => {
  const service = new TestTranslationService("en", "locales", async () => messages);

  beforeAll(() => service.init());

  it.each<[string, string[], string]>([
    // A company's name that ends in a period ends the sentence.
    ["end", ["Harbor Print Co."], "You joined Harbor Print Co."],
    ["first", ["Harbor Print Co."], "You joined Harbor Print Co. It's open."],
    ["twice", ["Harbor Print Co."], "You joined Harbor Print Co. Open Harbor Print Co."],
    // Any other gets the message's period, as before.
    ["end", ["Acme Dental"], "You joined Acme Dental."],
    ["first", ["Acme Dental"], "You joined Acme Dental. It's open."],
    ["end", ["St. Mary"], "You joined St. Mary."],
    ["end", [""], "You joined ."],
    // In the middle of a sentence, and at the end of one with no period, the
    // name's own period stays.
    ["middle", ["Harbor Print Co."], "You joined Harbor Print Co. today."],
    ["noPeriod", ["Harbor Print Co."], "Joined Harbor Print Co."],
    // An ellipsis isn't the sentence's period.
    ["ellipsis", ["Harbor Print Co."], "Joining Harbor Print Co.…"],
    ["threeDots", ["Harbor Print Co."], "Joining Harbor Print Co...."],
    ["threeDots", ["Acme Dental"], "Joining Acme Dental..."],
    // Several values, each by its own ending.
    ["two", ["Ace IT Inc.", "Harbor Print Co."], "Ace IT Inc. now manages Harbor Print Co."],
    ["two", ["Ace IT Inc.", "Acme Dental"], "Ace IT Inc. now manages Acme Dental."],
    [
      "twoEnds",
      ["Harbor Print Co.", "Acme Dental"],
      "You left Harbor Print Co. You joined Acme Dental.",
    ],
    [
      "twoEnds",
      ["Acme Dental", "Harbor Print Co."],
      "You left Acme Dental. You joined Harbor Print Co.",
    ],
    ["three", ["A", "B Co.", "C"], "C moved A to B Co."],
  ])("%s with %j", (id, [p1, p2, p3], sentence) => {
    expect(service.translate(id, p1, p2, p3)).toBe(sentence);
    expect(service.t(id, p1, p2, p3)).toBe(sentence);
  });

  it("puts a value in as it is, whatever it looks like", () => {
    for (const name of ["$&", "$1", "$'", "<b>Co</b>", "\\1", "a.b"]) {
      expect(service.t("end", name)).toBe(`You joined ${name}.`);
    }
    expect(service.t("end", "$&.")).toBe("You joined $&.");
    expect(service.translate("end", 3)).toBe("You joined 3.");
  });

  it("leaves out nothing for a value it isn't given", () => {
    expect(service.t("two", "Ace IT Inc.")).toBe("Ace IT Inc. now manages __$2__.");
    expect(service.t("missing", "Harbor Print Co.")).toBe("");
  });
});
