// Keykeeper: which input events are PassBundle's own fill. The save and update prompts take a
// field's value only from the person's own typing or pasting (a trusted event) or from
// PassBundle's fill; a page's own script setting a value and sending an input event counts for
// nothing (autofill-overlay-content.service.ts; DESIGN.md, "What a web page learns from the
// extension"). PassBundle's fill sends its events from this same content script, so it marks the
// element it's sending them to while it does.

let fillTarget: EventTarget | null = null;

/** Sends an event to an element as PassBundle's own fill. */
export function dispatchOwnFillEvent(element: EventTarget, event: Event): boolean {
  const previous = fillTarget;
  fillTarget = element;
  try {
    return element.dispatchEvent(event);
  } finally {
    fillTarget = previous;
  }
}

/** Whether an event is one PassBundle's fill is sending right now, to its own element. */
export function isOwnFillEvent(event: Event): boolean {
  return fillTarget !== null && event.target === fillTarget;
}
