import { batch, signal } from '@preact/signals';
import { QuestState as State, type Journal as Told, type Quest as ToldQuest, type QuestPart as ToldPart } from '@atrinik/play-protocol';
import type { Journal, Need, Quest, QuestPart, QuestState } from '../play/journal.ts';

/** The first journal can come in several messages that nothing marks as such. They come at once, and nobody begins a quest so soon. */
const START_MS = 2000;

/** What the journal needs from around it. */
export interface Desk {
  now(): number;
  /** The number of a picture. */
  face(image: string): number | undefined;
  /** Tells the player about something new. */
  tell(text: string): void;
}

const stateOf = (state: State): QuestState => (state === State.COMPLETED ? 'completed' : state === State.FAILED ? 'failed' : 'running');

/** The quests of the character, as the server tells them. `spec/play.md` has the rules under "The journal". */
export class Quests implements Journal {
  readonly quests = signal<readonly Quest[]>([]);
  readonly news = signal<ReadonlySet<number>>(new Set());
  readonly #desk: Desk;
  /** In the order in which they were told first. */
  #told = new Map<number, ToldQuest>();
  #parts = new Map<number, ToldPart>();
  #started = -Infinity;
  /** The names of what the player had not seen yet when the connection was lost. The numbers are others now. */
  #unseen: ReadonlySet<string> = new Set();

  constructor(desk: Desk) { this.#desk = desk; }

  receive({ isStart, quests, parts, questsGone }: Told): void {
    if (isStart) {
      [this.#told, this.#parts, this.#started] = [new Map(), new Map(), this.#desk.now()];
      this.news.value = new Set();
    }
    const isNews = this.#desk.now() - this.#started > START_MS;
    const [before, had] = [new Map(this.#told), new Map(this.#parts)];
    for (const id of questsGone) this.#told.delete(id);
    for (const [id, { quest }] of this.#parts) if (!this.#told.has(quest)) this.#parts.delete(id);
    for (const quest of quests) this.#told.set(quest.id, quest);
    for (const part of parts) if (this.#told.has(part.quest)) this.#parts.set(part.id, part);
    batch(() => {
      this.quests.value = this.#list();
      const changed = new Set([...quests.map(({ id }) => id), ...parts.map(({ quest }) => quest)].filter((id) => this.#told.has(id) && (isNews || this.#unseen.has(this.#told.get(id)!.name))));
      const news = new Set([...this.news.value, ...changed].filter((id) => this.#told.has(id)));
      if (news.size > 0 || this.news.value.size > 0) this.news.value = news;
      if (isNews) for (const id of changed) for (const text of this.#changes(this.#told.get(id)!, before.get(id), parts.filter(({ quest }) => quest === id), had)) this.#desk.tell(text);
    });
  }

  /** What is new about a quest, in words. */
  #changes({ name, state }: ToldQuest, before: ToldQuest | undefined, parts: readonly ToldPart[], had: ReadonlyMap<number, ToldPart>): string[] {
    const [now, last] = [stateOf(state), before && stateOf(before.state)];
    if (now !== 'running' && now !== last) return [now === 'completed' ? `You have completed the quest “${name}”.` : `The quest “${name}” has failed.`];
    if (!before) return [`New quest: “${name}”. Your journal tells you more.`];
    const said = parts.flatMap(({ id, name: part, state: is, need }): string[] => {
      const known = had.get(id);
      const [ends, ended] = [stateOf(is), known && stateOf(known.state)];
      if (ends !== 'running') return ends === ended || part === '' ? [] : [`${name}: “${part}” ${ends === 'completed' ? 'is done' : 'has failed'}.`];
      if (need && known?.need && need.have !== known.need.have) return [`${name}: ${need.have} of ${need.count} ${need.name}.`];
      return known ? [] : [`${name}: there is more to do. Your journal tells you what.`];
    });
    return [...new Set(said)];
  }

  #list(): readonly Quest[] {
    const all = [...this.#parts.values()];
    // Whatever is inside of a part that is not there shows beside it, and no circle goes on for ever.
    const inside = (quest: number, part: number, above: readonly number[]): QuestPart[] =>
      all.filter((one) => one.quest === quest && !above.includes(one.id) && this.#around(one) === part).map((one) => {
        const { id, name, text, state, need } = one;
        const needs: Need | undefined = need && { name: need.name, face: need.image === '' ? undefined : this.#desk.face(need.image), count: need.count, have: need.have };
        return { id, name, text, state: stateOf(state), need: needs, parts: inside(quest, id, [...above, id]) };
      });
    return [...this.#told.values()].map(({ id, name, state }) => ({ id, name, state: stateOf(state), parts: inside(id, 0, []) }));
  }

  #around({ inside, quest }: ToldPart): number { return inside !== 0 && this.#parts.get(inside)?.quest === quest ? inside : 0; }

  /** The pictures are there now. */
  redraw(): void { this.quests.value = this.#list(); }

  seen(): void { if (this.news.value.size > 0) this.news.value = new Set(); }

  /** Shows what was known before the connection was lost until the server tells it again. */
  resume({ quests, news }: Quests): void {
    this.quests.value = quests.value;
    this.news.value = news.value;
    this.#unseen = new Set(quests.value.filter(({ id }) => news.value.has(id)).map(({ name }) => name));
  }
}
