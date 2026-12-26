// Keykeeper: what an export leaves out, counted for the pages that say so
// (DESIGN.md, "Attached files and exports"): the files attached to items, on
// Export and in the dialogs that delete an organization, an account, or all of
// either's items; and the items a .csv has no place for, on Export.

import { CipherType } from "../enums";

/** What counting needs of an item: as synced, as the server answers it, or opened. */
interface ItemWithFiles {
  attachments?: readonly unknown[] | null;
  deletedDate?: string | Date | null;
}

/** How many files are attached to these items. Those of items in the trash don't count. */
export function attachedFiles(items: readonly ItemWithFiles[]): number {
  return items
    .filter((item) => item.deletedDate == null)
    .reduce((files, item) => files + (item.attachments?.length ?? 0), 0);
}

/** How many of these items a .csv export leaves out: it has only logins and secure notes. */
export function itemsNotInCsv(
  items: readonly { type: CipherType; deletedDate?: string | Date | null }[],
): number {
  return items.filter(
    (item) =>
      item.deletedDate == null &&
      item.type !== CipherType.Login &&
      item.type !== CipherType.SecureNote,
  ).length;
}
