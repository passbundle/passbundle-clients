// Keykeeper: an organization's email domains and work sites, as each member's
// sync carries them (`keykeeperEmailDomains`, `keykeeperWorkSites`). Only the
// apps on the member's own device use them, to tell work logins from personal
// ones (DESIGN.md, "Work and personal", "One classifier" and "Work sites").

/** The strings of a list the server sent; anything else, or no list, is none. */
export function orgSiteList(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((v): v is string => typeof v === "string" && v.trim() !== "");
}
