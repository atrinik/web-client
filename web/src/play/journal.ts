import type { ReadonlySignal } from '@preact/signals';

export type QuestState = 'running' | 'completed' | 'failed';

/** What a part of a quest still needs. */
export interface Need {
  readonly name: string;
  /** The number of its picture. */
  readonly face: number | undefined;
  readonly count: number;
  readonly have: number;
}

export interface QuestPart {
  readonly id: number;
  readonly name: string;
  /** With the game's markup. */
  readonly text: string;
  readonly state: QuestState;
  readonly need: Need | undefined;
  /** The parts inside of it. */
  readonly parts: readonly QuestPart[];
}

export interface Quest {
  readonly id: number;
  readonly name: string;
  readonly state: QuestState;
  readonly parts: readonly QuestPart[];
}

/** The quests that the character has begun, in the order in which they began. */
export interface Journal {
  readonly quests: ReadonlySignal<readonly Quest[]>;
  /** Those that are new or different since the player last looked. */
  readonly news: ReadonlySignal<ReadonlySet<number>>;
  /** The player has looked. */
  seen(): void;
}
