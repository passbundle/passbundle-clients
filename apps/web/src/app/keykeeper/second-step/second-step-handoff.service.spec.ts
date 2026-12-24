import { UserId } from "@bitwarden/common/types/guid";

import { KeykeeperSecondStepHandoffService } from "./second-step-handoff.service";

describe("KeykeeperSecondStepHandoffService", () => {
  it("stores and clears the sign-up handoff in memory only", () => {
    const service = new KeykeeperSecondStepHandoffService();
    const userId = "00000000-0000-0000-0000-000000000001" as UserId;

    service.set({ userId, masterPasswordHash: "mp-hash", strict: false });
    expect(service.get()).toEqual({ userId, masterPasswordHash: "mp-hash", strict: false });

    service.clear();
    expect(service.get()).toBeNull();
  });
});
