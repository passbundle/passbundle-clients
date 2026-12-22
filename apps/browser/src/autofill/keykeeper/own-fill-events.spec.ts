import { dispatchOwnFillEvent, isOwnFillEvent } from "./own-fill-events";

describe("own-fill-events", () => {
  it("marks an event as PassBundle's own fill only while it's being sent, to its own element", () => {
    const field = document.createElement("input");
    const other = document.createElement("input");
    document.body.append(field, other);
    const seen: boolean[] = [];
    field.addEventListener("input", (event) => {
      seen.push(isOwnFillEvent(event));
      // A page's listener sending its own event to another field meanwhile.
      const nested = new Event("input");
      other.dispatchEvent(nested);
    });
    other.addEventListener("input", (event) => seen.push(isOwnFillEvent(event)));

    dispatchOwnFillEvent(field, new Event("input"));
    field.dispatchEvent(new Event("input"));

    expect(seen).toEqual([true, false, false, false]);
  });
});
