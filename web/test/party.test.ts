import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fit, Party } from '../src/play/party.ts';
import { Play } from '../src/play/play.ts';
import { Receive } from '../src/protocol/commands.ts';
import { PacketWriter } from '../src/protocol/packet.ts';
import type { Session } from '../src/session.ts';

const record = (kind: number) => new PacketWriter(Receive.PARTY).u8(kind);
const body = (packet: PacketWriter) => packet.frame().subarray(3);
const update = (name: string, health = 100, mana = 100) => record(6).string(name).u8(health).u8(mana);
const list = (...all: [string, string][]) => all.reduce((packet, [name, leader]) => packet.string(name).string(leader), record(1));

function start(self = 'Zed') {
  const sent: string[] = [];
  const session = { phase: 'playing', command: (packet: PacketWriter) => sent.push(Buffer.from(packet.frame().subarray(3, -1)).toString()) } as unknown as Session;
  const party = new Party(session, () => self);
  return { party, session, get: (packet: PacketWriter) => party.receive(body(packet)), take: () => sent.splice(0) };
}

test('joining asks for what does not come by itself, and members come and go', () => {
  const { party, get, take } = start();
  get(update('Mira'));
  assert.deepEqual(party.members.value, [], 'without a party there are no members');
  get(record(3).string('Two  Words'));
  assert.deepEqual(take(), ['/party list', '/party loot']);
  get(list(['Others', 'Tom'], ['Two  Words', 'Mira']));
  get(update('Zed', 80, 40));
  get(update('Mira', 50, 60));
  assert.deepEqual([party.name.value, party.leader.value, party.leads, party.others], ['Two  Words', 'Mira', false, [{ name: 'Mira', health: 50, mana: 60 }]]);
  const before = party.members.value;
  get(update('Mira', 50, 60));
  assert.equal(party.members.value, before, 'the same again changes nothing');
  get(update('Mira', 49, 60));
  assert.deepEqual(party.members.value.map(({ name, health }) => [name, health]), [['Zed', 80], ['Mira', 49]]);
  get(record(7).string('Mira'));
  assert.deepEqual([party.others, take()], [[], ['/party list']], 'someone else leads now');
  get(record(2).string('Tom').u8(1).u8(2).string('Zed').u8(3).u8(4));
  assert.deepEqual(party.members.value.map(({ name }) => name), ['Tom', 'Zed']);
  get(record(5));
  assert.deepEqual([party.name.value, party.members.value, party.leader.value], [undefined, [], '']);
  assert.throws(() => get(record(8)), /unknown/);
  assert.throws(() => get(record(6).string('Tom').u8(1)), /ends early/);
});

test('texts of the game tell who leads and the rule for loot', () => {
  const { party, get } = start();
  party.told('You are the new leader of party X!');
  assert.equal(party.leader.value, '', 'without a party they mean nothing');
  get(record(3).string('X'));
  party.told('Current looting mode: [green]split[/green].');
  assert.equal(party.loot.value, 'split');
  party.told("Party looting mode changed to 'owner'.");
  assert.equal(party.loot.value, 'owner');
  party.told('Current looting mode: constructor.');
  assert.equal(party.loot.value, undefined);
  party.told('You are the new leader of party X!');
  assert.equal(party.leads, true);
  party.told('Mira is the new leader of your party.');
  assert.deepEqual([party.leader.value, party.leads], ['Mira', false]);
});

test('commands have the bytes that the server compares', () => {
  const { party, get, take } = start();
  party.form('  New One ');
  party.form(' ');
  party.join('a  B ', '123456789');
  party.lock('');
  party.lock('abc');
  party.share('random');
  party.remove('Mira');
  party.promote('Tom');
  party.join('x'.repeat(250));
  assert.deepEqual(take(), ['/party form New One', '/party join a  B \t12345678', '/party password ', '/party password abc', '/party loot random', '/party kick Mira', '/party leader Tom']);
  assert.deepEqual([fit('ééééé'), fit('a€€€'), fit('a[b]\tc')], ['éééé', 'a€€', 'a b  c']);
  get(record(4).string('Shut'));
  assert.deepEqual([party.locked.value, party.called.value], ['Shut', 1]);
  party.join('Shut', 'x');
  assert.equal(party.locked.value, undefined);
});

test('after a lost connection the character goes back into its party', () => {
  const first = start();
  first.party.join('Friends', 'old');
  first.get(record(3).string('Friends'));
  assert.equal(first.party.ticket, undefined, 'a party of one has gone with the connection');
  first.get(update('Mira'));
  first.party.told("The password for party Friends changed to 'new'.");
  assert.deepEqual(first.party.ticket, { name: 'Friends', password: 'new' });
  const second = start();
  second.party.resume(first.party.ticket);
  assert.deepEqual(second.take(), []);
  second.party.begin();
  assert.deepEqual(second.take(), ['/party join Friends\tnew']);
  assert.deepEqual(second.party.ticket, first.party.ticket, 'another loss before the answer');
  second.get(record(3).string('Friends'));
  second.get(update('Mira'));
  second.get(record(5));
  assert.equal(second.party.ticket, undefined, 'who left stays away');
});

test('a list or members asked for by command call for the window', () => {
  const { session, take } = start();
  const play = new Play(session, 'Zed');
  for (const text of ['/party list', '/party  who', '/party loot', '/party']) play.say(text);
  assert.deepEqual([play.party.called.value, take().length], [2, 4]);
});
