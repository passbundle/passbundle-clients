// Keykeeper: what the save prompt is told about the person's work and personal
// accounts (DESIGN.md, "Work and personal"). Types only, so the prompt's own
// script carries none of the background's code.

/** The offer to save in the person's other account, when the login looks like it belongs there. */
export type KeykeeperNudge = {
  /** Which account the offer saves into. */
  to: "work" | "personal";
  /** That account's email, shown under the offer. */
  email: string;
};

export type KeykeeperSaveExtras = {
  /** Save puts the login straight into the person's own folder, without the editor. */
  ownFolder?: boolean;
  nudge?: KeykeeperNudge;
};
