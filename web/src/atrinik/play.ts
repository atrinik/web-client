import { signal } from '@preact/signals';
import type { Place } from '@atrinik/play-protocol';
import type { Moving } from '../controls.ts';
import type { Line, Play as AnyPlay, WorldView } from '../play/play.ts';
import type { Message, Self } from '../server.ts';
import { Chart } from '../world/chart.ts';
import type { MapState } from '../world/map.ts';
import type { World } from './world.ts';

/** Messages kept. */
const MESSAGES = 300;

/** A character on the new server. So far it can only look around, so all that a server may offer besides is left out. */
export class Play implements AnyPlay {
  readonly character: string;
  readonly self = signal<Self | undefined>(undefined);
  readonly place = signal('');
  readonly hover = signal('');
  readonly loading = signal('Loading the world…');
  readonly lines = signal<readonly Line[]>([]);
  readonly announcement = signal<{ readonly text: string; readonly color: string } | undefined>(undefined);
  readonly music = signal('');
  readonly map = signal<MapState | undefined>(undefined);
  readonly world: World;
  /** Walking comes later. */
  readonly moving: Moving = { push() {}, click() {} };
  chart = new Chart();
  view: WorldView | undefined;
  closed = false;
  #next = 1;

  constructor(character: string, world: World) {
    this.character = character;
    this.world = world;
    world.changed = (state) => {
      // Before the map changes, since whatever draws it reads both.
      this.chart.note(state);
      this.map.value = state;
    };
  }

  /** The character is in the game. */
  begin(id: number): void { this.self.value = { id, weight: 0, name: this.character }; }

  at({ name, music }: Place): void {
    this.place.value = name;
    this.music.value = music;
  }

  /** Tells the player something, but not again after each lost connection; `large` also in large words. */
  once(text: string, large = false): void {
    if (this.lines.value.some((line) => line.text === text)) return;
    this.note(text);
    if (large) this.announcement.value = { text, color: 'ffffff' };
  }

  note(text: string): void {
    const line: Message = { kind: 0, color: 'a9b0b8', text };
    this.lines.value = [...this.lines.value.slice(1 - MESSAGES), { ...line, id: this.#next++ }];
  }

  resume(before: AnyPlay): void {
    if (!(before instanceof Play)) return;
    this.world.resume(before.world);
    this.chart = before.chart;
    this.chart.restart();
    this.place.value = before.place.value;
    this.music.value = before.music.value;
    this.lines.value = before.lines.value;
    this.#next = before.#next;
  }

  stop(): void {
    this.closed = true;
    this.world.stop();
    this.view?.stop();
  }
}
