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

/** How far a quest or a part of it is, to compare. */
const stamp = (...what: readonly (string | number | undefined)[]): string => JSON.stringify(what.map((one) => one ?? ''));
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
  /** What was known when the connection was lost, and what of it the player had not seen. The numbers are others now, so by name. */
  #last: { readonly known: ReadonlySet<string>; readonly unseen: ReadonlySet<string> } | undefined;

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
      const changed = new Set([...quests.map(({ id }) => id), ...parts.map(({ quest }) => quest)].filter((id) => this.#told.has(id) && (isNews || this.#missed(this.#told.get(id)!, parts))));
      const news = new Set([...this.news.value, ...changed].filter((id) => this.#told.has(id)));
      if (news.size > 0 || this.news.value.size > 0) this.news.value = news;
      if (isNews) for (const id of changed) for (const text of this.#changes(this.#told.get(id)!, before.get(id), parts.filter(({ quest }) => quest === id), had)) this.#desk.tell(text);
    });
  }

  /** Whether a quest of the first journal after a cut is unknown to the player as it is now. */
  #missed(quest: ToldQuest, parts: readonly ToldPart[]): boolean {
    if (!this.#last) return false;
    const { known, unseen } = this.#last;
    return unseen.has(quest.name) || [stamp(quest.name, quest.state), ...parts.filter((one) => one.quest === quest.id).map((one) => stamp(quest.name, one.state, one.name, one.need?.have))].some((one) => !known.has(one));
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
    const inside = (quest: number, part: number): QuestPart[] =>
      all.filter((one) => one.quest === quest && this.#around(one) === part).map((one) => {
        const { id, name, text, state, need } = one;
        const needs: Need | undefined = need && { name: need.name, face: need.image === '' ? undefined : this.#desk.face(need.image), count: need.count, have: need.have };
        return { id, name, text, state: stateOf(state), need: needs, parts: inside(quest, id) };
      });
    return [...this.#told.values()].map(({ id, name, state }) => ({ id, name, state: stateOf(state), parts: inside(id, 0) }));
  }

  /** The part around another one, or 0. Whatever is inside of a part that is not there shows beside it, and so do parts in a circle. */
  #around({ id, inside, quest }: ToldPart): number {
    const above = new Set<number>();
    for (let one = this.#parts.get(inside); one?.quest === quest && !above.has(one.id); one = this.#parts.get(one.inside)) above.add(one.id);
    return above.has(inside) && !above.has(id) ? inside : 0;
  }

  /** The pictures are there now. */
  redraw(): void { this.quests.value = this.#list(); }

  seen(): void { if (this.news.value.size > 0) this.news.value = new Set(); }

  /** Shows what was known before the connection was lost until the server tells it again. */
  resume(before: Quests): void {
    const { quests, news } = before;
    this.quests.value = quests.value;
    this.news.value = news.value;
    // Cut again before the whole journal came, what was known before that still counts.
    if (before.#started === -Infinity) return void (this.#last = before.#last);
    const last = before.#desk.now() - before.#started > START_MS ? undefined : before.#last;
    const parts = [...before.#parts.values()].map((one) => stamp(before.#told.get(one.quest)!.name, one.state, one.name, one.need?.have));
    this.#last = { known: new Set([...(last?.known ?? []), ...[...before.#told.values()].map(({ name, state }) => stamp(name, state)), ...parts]), unseen: new Set([...(last?.unseen ?? []), ...quests.value.filter(({ id }) => news.value.has(id)).map(({ name }) => name)]) };
  }
}
