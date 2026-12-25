// Keykeeper: the files attached to items, counted for the pages that say an
// export leaves them out (DESIGN.md, "Attached files and exports"): Export,
// and the dialogs that delete an organization or an account.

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
