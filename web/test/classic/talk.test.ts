import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Dialogue } from '../../src/play/talk.ts';
import { tileKey, type MapState, type Tile } from '../../src/world/map.ts';
import { Play } from '../../src/classic/play/play.ts';
import { readBook, readDialogue, readHelp, readNotice } from '../../src/classic/play/talk.ts';
import { Receive, Send } from '../../src/classic/protocol/commands.ts';
import { PacketWriter } from '../../src/classic/protocol/packet.ts';
import type { Session } from '../../src/classic/session.ts';

const body = (packet: PacketWriter) => packet.frame().subarray(3);
const packet = () => new PacketWriter(Receive.INTERFACE);
const HELP = 'help main\ntitle General Help\nmsg\nFirst.\n\nSecond.\nendmsg\nend\nhelp Say\nautocomplete 1\nmsg\nTalk.\nendmsg\nend\n';

function world(x: number, someone?: readonly [x: number, y: number], generation = 1): MapState {
  const tile = { objects: new Map([[0, { name: 'Bob', target: { id: 5, friend: true } }]]) } as unknown as Tile;
  return {
    generation, width: 17, height: 17, originX: x - 8, originY: 42, player: { x, y: 50, level: 0, subLayer: 0 },
    info: { path: '' }, position: [0, 0],
    levels: new Map([[0, new Map(someone ? [[tileKey(...someone), tile]] : [])]]),
  } as unknown as MapState;
}

function game(state: MapState) {
  const sent: number[][] = [];
  const session = { phase: 'playing', command: (one: PacketWriter) => sent.push([...one.frame().subarray(2)]) } as unknown as Session;
  const play = new Play(session, 'Zed', () => Promise.resolve(HELP));
  const now = { state };
  play.world = { get state() { return now.state; }, receive: () => true } as unknown as NonNullable<Play['world']>;
  const talks = () => sent.splice(0).filter(([command]) => command === Send.TALK).map(([, mode, ...rest]) => [mode, new TextDecoder('latin1').decode(Uint8Array.from(rest))]);
  const speak = (one: PacketWriter) => play.receive({ command: Receive.INTERFACE, body: body(one) });
  const move = (next: MapState) => { now.state = next; play.receive({ command: Receive.MAP, body: new Uint8Array() }); };
  return { play, sent, talks, speak, move };
}

test('a dialogue has a title, a text, answers, a picture and an input', () => {
  const read = readDialogue(body(packet().u8(3).string('[b]Bob[/b]').u8(0).string('Hello').u8(1).string('[a]Hi[/a]').u8(1).string('[a]Bye[/a]')
    .u8(13).u16(7).u8(1).u8(5).u8(4).string('3').u8(5).string('deposit ').u8(7).u8(8).u8(14).u16(8 | 128).u32(9).u16(33).u32(4)))!;
  const { objects, ...rest } = read;
  assert.deepEqual(rest, {
    title: 'Bob', parts: [{ text: 'Hello' }], answers: [{ text: '[a]Hi[/a]' }, { text: '[a]Bye[/a]' }], animation: { number: 7, facing: 5 }, input: { text: '3', prefix: 'deposit ', raw: true, empty: true },
  } satisfies Omit<Dialogue, 'objects'>);
  assert.deepEqual([objects!.get(9)?.face, objects!.get(9)?.count], [33, 4]);
  assert.equal(readDialogue(new Uint8Array()), undefined);
  const more = readDialogue(body(packet().u8(11).u8(12).string(' again')), read)!;
  assert.deepEqual([more.title, more.parts[0]!.text, more.answers.length], ['Bob', 'Hello again', 2]);
  assert.equal(readDialogue(body(packet().u8(0).string('x').u8(99).u8(1)))!.parts[0]!.text, 'x');
  assert.throws(() => readDialogue(Uint8Array.of(0, 65)), /unterminated/);
});

test('what an answer asks for goes where it belongs', () => {
  const { play, talks, sent } = game(world(100));
  const say = (text: string) => { play.talk.answer(text); return talks(); };
  assert.deepEqual(say('buy 5 x'), [[1, 'buy 5 x\0']]);
  assert.deepEqual(say('/talk 1 a b'), [[1, 'a b\0']]);
  assert.deepEqual(say('/talk 2 258 read'), [[2, '\0\0\x01\x02read\0']]);
  assert.deepEqual(say('/talk 5 "Two Words" hi'), [[5, 'Two Words\0hi\0']]);
  for (const wrong of ['/talk', '/talk 6 x', '/talk 2 x y', '/talk 5 Bob hi', '', 'é'.repeat(1501)]) assert.deepEqual(say(wrong), []);
  assert.equal(play.lines.value.length, 5, 'everything but silence is told');
  play.talk.answer('/who');
  assert.deepEqual(sent.splice(0), [[Send.PLAYER_CMD, 47, 119, 104, 111, 0]]);
  play.say('/talk 1 yo');
  assert.deepEqual(talks(), [[1, 'yo\0']]);
});

test('text that only looks like help or talk goes to the server once', () => {
  const { play, sent } = game(world(100));
  for (const text of ['/help?', '/help-me', '/talk!']) {
    play.say(text);
    play.talk.answer(text);
  }
  assert.deepEqual(sent.map(([command]) => command), Array<number>(6).fill(Send.PLAYER_CMD));
});

test('a link gives back a text command instead of running it', () => {
  const { play, sent, talks, speak } = game(world(100));
  speak(packet().u8(0).string('x'));
  assert.equal(play.talk.follow({ kind: 'say', text: '/drop all' }), '/drop all');
  assert.deepEqual(sent, []);
  assert.equal(play.talk.follow({ kind: 'close', text: '/apply' }), '/apply');
  assert.deepEqual(talks(), [[6, '']]);
  assert.equal(play.talk.follow({ kind: 'say', text: '/talk 1 yo' }), undefined);
  assert.deepEqual(talks(), [[1, 'yo\0']]);
});

test('a dialogue does not grow without end', () => {
  let read = readDialogue(body(packet().u8(0).string('a'.repeat(30_000))));
  assert.equal(read!.parts[0]!.text.length, 20_000);
  for (let i = 0; i < 600; i += 1) read = readDialogue(body(packet().u8(11).u8(1).string(`${i}`).u8(14).u16(0).u32(i)), read);
  assert.deepEqual([read!.answers.length, read!.answers.at(-1)!.text, read!.objects!.size], [500, '499', 500]);
});

test('walking to someone behind a wall ends', () => {
  const { play, sent } = game(world(100, [106, 50]));
  play.combat.approach({ id: 5, friend: true, x: 106, y: 50, level: 0 }, () => assert.fail('never there'), 0);
  for (let now = 500; now < 9000; now += 500) play.combat.moved(now);
  assert.equal(play.combat.chasing, false);
  assert.equal(sent.at(-1)![0], Send.MOVE);
});

test('typed answers follow the prefix and carry no markup', () => {
  const { play, talks, speak } = game(world(100));
  assert.equal(play.talk.type('x'), false);
  speak(packet().u8(0).string('How much?').u8(4).string('').u8(5).string('deposit '));
  assert.equal(play.talk.type('  '), false);
  assert.equal(play.talk.type(' 5  [b] '), true);
  assert.deepEqual(talks(), [[1, 'deposit 5 &lsqb;b&rsqb;\0']]);
});

test('a friend is walked to and then greeted', () => {
  const { play, sent, move } = game(world(100, [106, 50]));
  play.creature({ object: { target: { id: 5, friend: true } }, x: 106, y: 50, level: 0 } as unknown as Parameters<Play['creature']>[0]);
  assert.deepEqual(sent.splice(0).map(([command]) => command), [Send.TARGET, Send.MOVE_PATH]);
  move(world(103, [106, 50]));
  assert.deepEqual(sent.splice(0), []);
  move(world(104, [106, 50]));
  assert.deepEqual(sent.splice(0), [[Send.MOVE, 0, 0, 0, 0, 0, 0], [Send.TALK, 7, 10, 8, 0, 0, 0, 0, 5, 104, 101, 108, 108, 111, 0]]);
  move(world(105, [110, 50]));
  assert.deepEqual(sent, [], 'they are not followed afterwards');
});

test('a dialogue ends by the server, by the player, by its link, and by walking away', () => {
  const { play, talks, speak, move } = game(world(100));
  const open = () => { speak(packet().u8(0).string('x')); talks(); };
  open();
  speak(packet());
  assert.deepEqual([play.talk.dialogue.value, talks()], [undefined, []]);
  open();
  play.talk.close();
  play.talk.close();
  assert.deepEqual(talks(), [[6, '']]);
  open();
  play.talk.follow({ kind: 'close', text: 'bye' });
  assert.deepEqual(talks(), [[1, 'bye\0'], [6, '']]);
  open();
  move(world(104));
  assert.ok(play.talk.dialogue.value);
  move(world(105));
  assert.deepEqual([play.talk.dialogue.value, talks()], [undefined, [[6, '']]]);
  open();
  move(world(105, undefined, 2));
  assert.equal(play.talk.dialogue.value, undefined, 'another map');
});

test('books, quests and help pages are read the same way', async () => {
  assert.deepEqual(readBook(body(new PacketWriter(Receive.BOOK).string('[book]Old [b]Tales[/b][/book]Once.').string('A[b]').string('today'))), { title: 'Old Tales', text: '[book]Old [b]Tales[/b][/book]Once.', signed: 'A[b], today' });
  const forged = readBook(body(new PacketWriter(Receive.BOOK).string('[book]Decree[/book]Pay.\n[i]The King[/i][book]').string('Mallory').string('day 3')));
  assert.equal(forged.signed, 'Mallory, day 3', 'no markup of the writer reaches it');
  const { play } = game(world(100));
  play.talk.quests();
  const book = { command: Receive.BOOK, body: body(new PacketWriter(Receive.BOOK).string('[title]No quests to speak of.[/title]')) };
  const other = { command: Receive.BOOK, body: body(new PacketWriter(Receive.BOOK).string('[book]Real[/book]x')) };
  play.receive(book);
  assert.equal(play.talk.page.value?.title, 'Quests');
  play.receive(book);
  assert.equal(play.talk.page.value?.title, 'Book');
  play.talk.quests();
  play.talk.closePage();
  play.receive(other);
  assert.equal((play.talk.page.value as { title: string } | undefined)?.title, 'Real', 'a book is never taken for them');
  play.talk.closePage();
  play.receive(book);
  assert.equal(play.talk.page.value as unknown, undefined, 'closed before they came');
  assert.deepEqual([...readHelp(HELP)], [['main', { title: 'General Help', text: 'First.\n\nSecond.' }], ['say', { title: 'Say', text: 'Talk.' }]]);
  play.say('/help SAY');
  await new Promise((done) => setTimeout(done));
  assert.equal(play.talk.page.value?.title, 'Say');
  await play.talk.help('nothing');
  assert.match(play.lines.value.at(-1)!.text, /no help about nothing/);
  await play.talk.help('[a=#charname]Bob[/a]');
  assert.doesNotMatch(play.lines.value.at(-1)!.text, /\[/);
});

test('notices may name an action and a time', () => {
  assert.deepEqual(readNotice(body(new PacketWriter(Receive.NOTIFICATION).u8(0).string('Too heavy').u8(1).string('/help x').u8(2).string('?HELP').u8(3).u32(5000))), { text: 'Too heavy', action: '/help x', milliseconds: 5000 });
});
