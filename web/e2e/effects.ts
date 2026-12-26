/**
 * Casts spells at creatures on a local Classic server, and checks that effects show instead of the old pictures: what flies, what it does to
 * whom it hits, a condition, and that nothing of them is left when they are off. Needs the same as `play.ts`.
 *
 *   npm run e2e:effects -- chromium|firefox|webkit [directory for screenshots and the film]
 */
import assert from 'node:assert/strict';
import { atMost, begin, BROWSERS, command, go, screenshots } from './local.ts';

const name = (process.argv[2] ?? 'chromium') as keyof typeof BROWSERS;
assert.ok(Object.hasOwn(BROWSERS, name), `no such browser: ${name}`);
const out = screenshots(process.argv[3] ?? 'e2e/screenshots');
atMost(300_000, name);

const letters = Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) => String.fromCharCode(97 + (byte % 26))).join('');
const started = performance.now();
const ok = (what: string) => console.log(`${name.padEnd(8)} ok ${((performance.now() - started) / 1000).toFixed(1).padStart(5)} s  ${what}`);
const browser = await BROWSERS[name]();
const size = { width: 1280, height: 720 };
const page = await browser.newPage({ viewport: size, recordVideo: { dir: out, size } });
page.setDefaultTimeout(12_000);
const errors: string[] = [];
page.on('pageerror', (error) => errors.push(error.message));
page.on('console', (message) => { if (message.type() === 'error' || message.text().startsWith('no effect')) errors.push(message.text()); });

/** The name and the bolt or place that shows for it, and what a hit of it looks like. */
const SPELLS = [
  ['firebolt', 'fire-bolt'], ['frostbolt', 'frost-bolt'], ['lightning', 'lightning'], ['magic bullet', 'magic-bolt'], ['negative energy bolt', 'dark-bolt'],
  ['cause light wounds', 'wound-bolt'], ['meteor', 'fire-rock'], ['asteroid', 'ice-rock'], ['firestorm', 'ground-fire'], ['icestorm', 'frost'],
] as const;

/** Everything that showed since it was last asked, and the names of what the server put on the layers of spells. */
const seen = () => page.evaluate(() => {
  const all = (window as unknown as { shown: { looks: Set<string>; names: Set<string> } }).shown;
  const told = { looks: [...all.looks], names: [...all.names] };
  all.looks.clear();
  all.names.clear();
  return told;
});

try {
  await begin(page, `e2e${letters}`, crypto.randomUUID().slice(0, 18), `E${letters}`);
  await page.waitForTimeout(1500);
  await page.evaluate(async () => {
    // What was really put into the world, from the page's own copy of the module.
    const { Stage } = await import(/* @vite-ignore */ '/src/world/magic/stage.ts' as string);
    const frame = Stage.prototype.frame;
    Stage.prototype.frame = function (...all: unknown[]) { frame.apply(this, all); (window as unknown as { count: number }).count = this.count; };
    const shown = Object.assign(window, { shown: { looks: new Set<string>(), names: new Set<string>() } }).shown;
    const magic = window.atrinik.app.play.value!.world.magic!;
    const [told, lasting, happened] = [magic.told.bind(magic), magic.lasting.bind(magic), magic.happened.bind(magic)];
    magic.told = (update, spellOf, nameOf, now) => {
      for (const [level, keys] of update.changed) for (const key of keys) for (const object of update.state.levels.get(level)?.get(key)?.objects.values() ?? []) {
        if (object.layer % 7 === 6 && object.face !== 0) shown.names.add(`${nameOf(object)}${object.animated ? ` direction ${object.animated.direction}` : ' picture'}`);
      }
      told(update, spellOf, nameOf, now);
    };
    magic.lasting = function* (now) { for (const each of lasting(now)) { shown.looks.add(each.look); yield each; } };
    magic.happened = (now) => { const all = happened(now); for (const { look } of all) shown.looks.add(look); return all; };
  });
  await command(page, '/tgm');
  for (const [spell] of SPELLS) await command(page, `/create spell_${spell.replaceAll(' ', '_')}`);
  // For enough mana, and so that nothing fails.
  for (const skill of ['wizardry spells', 'divine prayers']) await command(page, `/addexp E${letters} ${skill} 80 levels`);
  await page.waitForTimeout(1000);
  ok('a new character knows spells');

  // Open ground outside the town, whose guards would help and whose tiles stop harmful magic. The kobold cannot move and lasts.
  const [map, x, y] = ['world_5_59', 14, 13] as const;
  await go(page, map, x + 4, y);
  await command(page, '/create 1 kobold speed 0.00001 maxhp 30000 hp 30000');
  await go(page, map, x, y);
  const target = page.getByRole('region', { name: 'Target' }).getByText('kobold');
  for (let i = 0; i < 12 && !await target.isVisible(); i++) {
    await page.keyboard.press('x');
    await page.waitForTimeout(250);
  }
  assert.ok(await target.isVisible(), 'no kobold to aim at');

  const cast = async (spell: string) => {
    await page.waitForFunction(() => window.atrinik.app.play.value!.condition.mana.now > 45, undefined, { timeout: 40_000 });
    await seen();
    assert.ok(await page.evaluate((what) => window.atrinik.app.play.value!.say(`/cast ${what}`), spell), `${spell} is not known`);
  };
  const missing: string[] = [];
  for (const [spell, look] of SPELLS) {
    await cast(spell);
    await page.waitForFunction(() => (window as unknown as { count: number }).count > 0, undefined, { timeout: 2000 }).catch(() => missing.push(`${spell} puts nothing into the world`));
    for (const [at, wait] of [150, 200, 250, 400].entries()) {
      await page.waitForTimeout(wait);
      await page.screenshot({ path: `${out}/${name}-${spell.replaceAll(' ', '-')}-${at}.png` });
    }
    await page.waitForTimeout(1200);
    const { looks, names } = await seen();
    console.log(`  ${spell}: ${looks.join(', ')} | told: ${names.join(', ')}`);
    if (!looks.includes(look)) missing.push(`${spell} does not show as ${look}`);
  }
  assert.deepEqual(missing, []);
  ok('every spell shows as an effect');

  await command(page, '/create slowness applied 1');
  await page.waitForFunction(() => (window as unknown as { shown: { looks: Set<string> } }).shown.looks.has('slowed'));
  ok('a condition shows');

  await page.evaluate(() => { window.atrinik.game.effects = 'off'; });
  await cast('firebolt');
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/${name}-off.png` });
  assert.deepEqual((await seen()).looks.includes('fire-bolt'), false, 'effects are asked for although they are off');
  assert.equal(await page.evaluate(() => (window as unknown as { count: number }).count), 0);
  ok('nothing is left of the effects when they are off');
  assert.deepEqual(errors, []);
} finally {
  await page.close();
  await browser.close();
}
