import { TestBed } from "@angular/core/testing";
import { Router } from "@angular/router";
import { mock } from "jest-mock-extended";

import { KEYKEEPER_TWO_STEP_SETUP } from "@bitwarden/auth/angular";
import { DialogService } from "@bitwarden/components";

import { KeykeeperStraightToSetUp } from "./straight-to-set-up";

describe("straight to set-up", () => {
  const router = { url: "/vault", navigate: jest.fn() };
  const dialogService = mock<DialogService>();
  let service: KeykeeperStraightToSetUp;

  beforeEach(() => {
    jest.resetAllMocks();
    router.url = "/vault";
    TestBed.configureTestingModule({
      providers: [
        KeykeeperStraightToSetUp,
        { provide: Router, useValue: router },
        { provide: DialogService, useValue: dialogService },
      ],
    });
    service = TestBed.inject(KeykeeperStraightToSetUp);
  });

  it("goes there at once when no window is open, without a setup session left from before", async () => {
    sessionStorage.setItem(KEYKEEPER_TWO_STEP_SETUP, JSON.stringify({ token: "left" }));
    await service.go();
    expect(router.navigate).toHaveBeenCalledWith(["/two-step-setup"]);
    expect(sessionStorage.getItem(KEYKEEPER_TWO_STEP_SETUP)).toBeNull();
  });

  it("leaves an item being edited alone until its window closes, then goes there once", async () => {
    let close = () => {};
    dialogService.keykeeperUntilNoneOpen.mockReturnValue(new Promise((done) => (close = done)));
    const first = service.go();
    // Its save was refused meanwhile, which says so again.
    const second = service.go();
    await Promise.resolve();
    expect(router.navigate).not.toHaveBeenCalled();

    close();
    await Promise.all([first, second]);
    expect(router.navigate).toHaveBeenCalledTimes(1);
  });

  it("stays when it's there already", async () => {
    router.url = "/two-step-setup";
    await service.go();
    expect(router.navigate).not.toHaveBeenCalled();
  });
});
