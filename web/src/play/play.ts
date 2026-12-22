import { signal } from '@preact/signals';
import type { Packet } from '../protocol/framer.ts';
import type { Message, Self, Session } from '../session.ts';

/** Messages kept. */
const MESSAGES = 300;

/** What the world view tells and is told. `Game` is the real one; tests have their own. */
export interface WorldView {
  readonly canvas: HTMLCanvasElement;
  zoom: number;
  receive(packet: Packet): boolean;
  stop(): void;
}

export interface Line extends Message { readonly id: number }

/** Everything the windows show about one character in the game. */
export class Play {
  readonly session: Session;
  readonly character: string;
  readonly self = signal<Self | undefined>(undefined);
  readonly place = signal('');
  readonly hover = signal('');
  /** Why the world cannot be seen yet. */
  readonly loading = signal('Loading the art…');
  readonly lines = signal<readonly Line[]>([]);
  world: WorldView | undefined;
  #next = 1;

  constructor(session: Session, character: string) {
    this.session = session;
    this.character = character;
  }

  message(message: Message): void {
    if (message.text.trim() === '') return;
    this.lines.value = [...this.lines.value.slice(1 - MESSAGES), { ...message, id: this.#next++ }];
  }

  /** Continues the messages of the game before the connection was lost. */
  resume(lines: readonly Line[]): void {
    this.#next = (lines.at(-1)?.id ?? 0) + 1;
    this.lines.value = lines;
  }

  receive(packet: Packet): void {
    this.world?.receive(packet);
  }

  stop(): void {
    this.world?.stop();
  }
}
