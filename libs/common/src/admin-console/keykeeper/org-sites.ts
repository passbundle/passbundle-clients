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

/** The most work sites an organization keeps (DESIGN.md, "Work and personal", "Work sites"). */
export const MAX_WORK_SITES = 50;

const DOMAIN =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * The work sites typed into the organization's settings, one per line, as the
 * server keeps them: lower case, without a trailing dot, each once. A line that
 * isn't a website's domain (a whole address, a path, a single word) is said in
 * plain words, as the server says it; empty lines are left out.
 */
export function parseWorkSites(text: string): { sites: string[] } | { error: string } {
  const sites: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const typed = line.trim();
    if (typed === "") {
      continue;
    }
    let site = typed.toLowerCase();
    while (site.endsWith(".")) {
      site = site.slice(0, -1);
    }
    if (!DOMAIN.test(site)) {
      return { error: `${typed} isn't a website's domain, like example.com.` };
    }
    if (!sites.includes(site)) {
      sites.push(site);
    }
  }
  if (sites.length > MAX_WORK_SITES) {
    return { error: `At most ${MAX_WORK_SITES} work sites.` };
  }
  return { sites };
}
