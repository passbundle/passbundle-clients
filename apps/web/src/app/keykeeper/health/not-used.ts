// Keykeeper: where an organization's login that nobody has used lately is,
// for its Reports (DESIGN.md, "When a login was last used"): its shared folders,
// and who can reach it, the groups and people those folders are assigned to,
// as candidates to remove or change. Owners and admins reach every item, so
// they aren't named. Names only, never anything in the item.

import { AccessReview, listNames } from "../access/access-review";

/** A message key and its values in words, as I18nService.t takes them. */
type Translate = (key: string, ...values: string[]) => string;

/** At most this many names, then "and N more". */
export const NOT_USED_MOST_NAMES = 6;

/** A login's shared folders and who can reach it, in words. */
export function notUsedPlaces(
  collectionIds: readonly string[] | null | undefined,
  review: Pick<AccessReview, "folders">,
  t: Translate,
  locale?: string,
): { folders: string; reach: string } {
  const ids = new Set(collectionIds ?? []);
  const folders = review.folders.filter((f) => ids.has(f.folder.id));
  if (folders.length === 0) {
    return { folders: t("keykeeperNotUsedNoFolder"), reach: t("keykeeperNotUsedOwnersOnly") };
  }
  const groups = new Set<string>();
  const people = new Set<string>();
  for (const folder of folders) {
    for (const person of folder.people) {
      for (const path of person.paths) {
        if (path.groupId == null) {
          people.add(person.member.name || person.member.email);
        } else if (path.groupName) {
          groups.add(t("keykeeperNotUsedGroup", path.groupName));
        }
      }
    }
  }
  const byName = (a: string, b: string) => a.localeCompare(b, locale, { sensitivity: "base" });
  const names = [...[...groups].sort(byName), ...[...people].sort(byName)];
  let reach: string;
  if (names.length === 0) {
    reach = t("keykeeperNotUsedOwnersOnly");
  } else if (names.length > NOT_USED_MOST_NAMES) {
    const shown = names.slice(0, NOT_USED_MOST_NAMES);
    reach = listNames(
      [...shown, t("keykeeperNotUsedMore", String(names.length - shown.length))],
      locale,
    );
  } else {
    reach = listNames(names, locale);
  }
  return {
    folders: listNames(folders.map((f) => f.folder.name).sort(byName), locale),
    reach,
  };
}
