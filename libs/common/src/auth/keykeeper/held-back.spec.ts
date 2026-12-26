import { keykeeperReadHeld, keykeeperSetUpFirst$ } from "./held-back";

describe("a session the server holds back", () => {
  it("goes to set-up for two-step login, and for nothing else the server says", () => {
    const heard = jest.fn();
    const subscription = keykeeperSetUpFirst$.subscribe(heard);
    keykeeperReadHeld("passwordGiven");
    keykeeperReadHeld(undefined);
    keykeeperReadHeld(null);
    expect(heard).not.toHaveBeenCalled();

    keykeeperReadHeld("setUpTwoStep");
    expect(heard).toHaveBeenCalledTimes(1);
    subscription.unsubscribe();
  });
});
