import { KeykeeperNoticeTurns } from "./notice-turns.service";

describe("which notice had the last turn", () => {
  it("is kept for each account by itself", () => {
    const turns = new KeykeeperNoticeTurns();
    expect(turns.last("ana")).toBeUndefined();
    turns.took("ana", "twoStepNudge");
    turns.took("bo", "wayBackReminder");
    turns.took("ana", "twoStepNeeded");
    expect([turns.last("ana"), turns.last("bo")]).toEqual(["twoStepNeeded", "wayBackReminder"]);
  });
});
