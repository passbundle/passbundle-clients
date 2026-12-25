import { Injectable, signal } from "@angular/core";

/**
 * Keykeeper: which of the notices over the vault's list had the last turn, for
 * each account, since the popup opened. Once that one is answered, or goes by
 * itself, no other takes its place until the popup opens again, so they never
 * come as a chain (vault.component's noticeTurn; DESIGN.md, "In the extension,
 * one notice at a time"). Kept in memory: the popup's page is a new one each
 * time it opens, and outlives the vault page when the person goes to another.
 */
@Injectable({ providedIn: "root" })
export class KeykeeperNoticeTurns {
  private readonly turns = signal<Record<string, string>>({});

  /** The notice that had the last turn for this account, if one did. */
  last(userId: string): string | undefined {
    return this.turns()[userId];
  }

  took(userId: string, notice: string) {
    this.turns.update((turns) =>
      turns[userId] === notice ? turns : { ...turns, [userId]: notice },
    );
  }
}
