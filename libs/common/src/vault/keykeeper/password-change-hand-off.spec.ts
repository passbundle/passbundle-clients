import {
  MAX_LIST,
  readHandOffAnswer,
  readHandOffRequest,
  readResults,
  readResultsRequest,
  WALK_RESULT_TONES,
  WALK_RESULT_WORDS,
  WALK_RESULTS,
} from "./password-change-hand-off";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

describe("Keykeeper password change hand-off messages", () => {
  const request = {
    command: "keykeeper.passwordChangeHandOff",
    requestId: "0f6c9a1e-4a7b-4c3d-9e2f-1a2b3c4d5e6f",
    cipherId: id(1),
    list: "offboarding",
    ids: [id(1), id(2), id(3)],
  };

  it("reads a hand-off of ids and a list's name, and nothing else", () => {
    expect(readHandOffRequest({ ...request, password: "never read", name: "Bank" })).toEqual({
      requestId: request.requestId,
      cipherId: id(1),
      list: "offboarding",
      ids: [id(1), id(2), id(3)],
    });
    for (const list of ["weak", "reused", "exposed"]) {
      expect(readHandOffRequest({ ...request, list })?.list).toBe(list);
    }
  });

  it("keeps each id once, in the order given", () => {
    expect(readHandOffRequest({ ...request, ids: [id(3), id(1), id(3), id(2)] })?.ids).toEqual([
      id(3),
      id(1),
      id(2),
    ]);
  });

  it("refuses a hand-off that isn't clean data", () => {
    const bad = [
      null,
      "a string",
      { ...request, requestId: undefined },
      { ...request, requestId: "<script>" },
      { ...request, requestId: "x".repeat(65) },
      { ...request, cipherId: 42 },
      { ...request, cipherId: "" },
      { ...request, cipherId: "../../etc" },
      { ...request, list: "everything" },
      { ...request, list: undefined },
      { ...request, ids: "one" },
      { ...request, ids: [id(1), { id: 2 }] },
      { ...request, ids: [id(1), "a b"] },
      { ...request, ids: Array.from({ length: MAX_LIST + 1 }, (_, i) => id(i)) },
    ];
    for (const value of bad) {
      expect(readHandOffRequest(value)).toBeNull();
    }
  });

  it("reads a question about results", () => {
    expect(readResultsRequest({ requestId: "r-1", ids: [id(1)], extra: true })).toEqual({
      requestId: "r-1",
      ids: [id(1)],
    });
    expect(readResultsRequest({ requestId: "r-1", ids: [1] })).toBeNull();
    expect(readResultsRequest({ ids: [id(1)] })).toBeNull();
  });

  it("reads the extension's answer to a hand-off", () => {
    expect(readHandOffAnswer({ handedOver: true, extra: "x" })).toEqual({ handedOver: true });
    for (const reason of ["locked", "otherAccount", "notAllowed", "running"]) {
      expect(readHandOffAnswer({ handedOver: false, reason })).toEqual({
        handedOver: false,
        reason,
      });
    }
    expect(readHandOffAnswer({ handedOver: false, reason: "because" })).toBeNull();
    expect(readHandOffAnswer({ handedOver: "yes" })).toBeNull();
    expect(readHandOffAnswer(null)).toBeNull();
  });

  it("reads results, leaving out anything that isn't an id and a known state", () => {
    const results = readResults({
      results: {
        [id(1)]: "changed",
        [id(2)]: "handover",
        [id(3)]: "hacked",
        "<b>": "changed",
        [id(4)]: 7,
      },
    });
    expect([...results.entries()]).toEqual([
      [id(1), "changed"],
      [id(2), "handover"],
    ]);
    expect(readResults(null).size).toBe(0);
    expect(readResults({ results: [id(1)] }).size).toBe(0);
  });

  it("has words and a badge for every result", () => {
    for (const result of WALK_RESULTS) {
      expect(WALK_RESULT_WORDS[result]).toMatch(/^keykeeperChangeResult/);
      expect(WALK_RESULT_TONES[result]).toBeDefined();
    }
  });
});
