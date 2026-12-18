// Keykeeper: whether the page a sign-in lands on says the site turned it down
// (DESIGN.md, "Saving"). Most sites answer a wrong password with the sign-in
// page again, as a page that loaded fine, so the request alone doesn't say it
// failed, and upstream offered to save or update the mistyped password; a
// person who answered Save or Update kept the wrong one. The background
// (overlay-notifications.background.ts) runs this in the page once the page
// after a submission has loaded, before it offers anything.
//
// Turned down means a password field is still shown, with an error the
// standard way: a field marked invalid (aria-invalid), or an alert or error
// message, as assisted password change reads a refused change
// (password-change-page.ts), a message that a password changed aside. A page
// with no password field (a welcome page, another site) or with one and no
// error (a code step, a password page after a username page) isn't turned
// down. Words aren't read, so this works in any language.

/**
 * Whether the page shows a sign-in form again, with an error. Self-contained:
 * the background runs it in the page (`BrowserApi.executeFunctionInTab`),
 * which works before the extension's own scripts are in the new page, so it
 * uses nothing from outside its own body.
 */
export function pageShowsRefusedSignIn(): boolean {
  const isShown = (element: Element): boolean => {
    if ((element as HTMLElement).hidden || element.closest("[hidden], [aria-hidden='true']")) {
      return false;
    }
    const view = element.ownerDocument && element.ownerDocument.defaultView;
    const style = view ? view.getComputedStyle(element) : null;
    return style == null || (style.display !== "none" && style.visibility !== "hidden");
  };
  const fields = Array.from(document.querySelectorAll("input")).filter(isShown);
  if (!fields.some((field) => field.type === "password")) {
    return false;
  }
  if (fields.some((field) => (field.getAttribute("aria-invalid") || "").toLowerCase() === "true")) {
    return true;
  }
  const changed = [
    /\bpassword\b[^.!?\n]{0,30}\b(changed|updated|saved)\b/i,
    /\b(changed|updated|saved)\b[^.!?\n]{0,20}\bpassword\b/i,
  ];
  const places = Array.from(
    document.querySelectorAll(
      "[role='alert'], [aria-live='assertive'], [class*='error' i], [class*='invalid' i], [class*='danger' i], [id*='error' i]",
    ),
  );
  return places.some((place) => {
    if (!isShown(place)) {
      return false;
    }
    const rendered = (place as HTMLElement).innerText;
    const text = (typeof rendered === "string" ? rendered : place.textContent || "")
      .replace(/\s+/g, " ")
      .trim();
    return text !== "" && text.length < 500 && !changed.some((words) => words.test(text));
  });
}
