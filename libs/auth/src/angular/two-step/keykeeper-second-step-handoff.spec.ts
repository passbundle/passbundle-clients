import { UserId } from "@bitwarden/common/types/guid";

import { KeykeeperSecondStepHandoff } from "./keykeeper-second-step-handoff";

describe("KeykeeperSecondStepHandoff", () => {
  it("holds the master password hash and Strict flag in memory only and clears them", () => {
    const handoff = new KeykeeperSecondStepHandoff();
    expect(handoff.get()).toBeNull();

    const userId = "00000000-0000-0000-0000-000000000001" as UserId;
    handoff.set({ userId, masterPasswordHash: "server-hash", strict: true });

    const read = handoff.get();
    expect(read).toEqual({ userId, masterPasswordHash: "server-hash", strict: true });

    // Mutating the returned copy does not mutate the holder.
    read!.masterPasswordHash = "tampered";
    expect(handoff.get()?.masterPasswordHash).toBe("server-hash");

    handoff.clear();
    expect(handoff.get()).toBeNull();
  });
});
