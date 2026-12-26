import { Subject } from "rxjs";

// Keykeeper: a rule came to require two-step login of someone who has none,
// and the server holds this web vault back to setting it up (DESIGN.md,
// "Straight to set-up"). A sync says so, and so does any request it refuses
// meanwhile, each with why in `keykeeperHeld`. The web vault goes to set-up.

/** The status of a request refused because the session is held back. */
export const KEYKEEPER_HELD_BACK_STATUS = 423;

const setUpFirst = new Subject<void>();

/** The server said two-step login has to be set up first. */
export const keykeeperSetUpFirst$ = setUpFirst.asObservable();

/** Reads why the server holds the session back, from a sync or a refused request. */
export function keykeeperReadHeld(held: unknown): void {
  if (held === "setUpTwoStep") {
    setUpFirst.next();
  }
}
