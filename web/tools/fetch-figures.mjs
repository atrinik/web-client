// Gets the pictures of people of a pinned content release, for a build that is
// deployed and for development, and adds their credits to those of the art.
//
//   npm run fetch-figures
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const VERSION = '1.63.0';
const SHA256 = 'a727f4b86c3224030771b1f93fdccf3c2ac97417b63914c157529e426ff8dde5';
const art = new URL('../public/art/', import.meta.url).pathname;
const out = new URL('../public/figures/', import.meta.url).pathname;

const response = await fetch(`https://github.com/atrinik/content/releases/download/v${VERSION}/atrinik-content-${VERSION}-figures.tar.gz`);
if (!response.ok) throw new Error(`the content release answered ${response.status}`);
const archive = Buffer.from(await response.arrayBuffer());
if (createHash('sha256').update(archive).digest('hex') !== SHA256) throw new Error('the pictures of people are not the pinned ones');

const directory = mkdtempSync(join(tmpdir(), 'atrinik-figures-'));
try {
  writeFileSync(join(directory, 'figures.tar.gz'), archive);
  execFileSync('tar', ['-xzf', 'figures.tar.gz'], { cwd: directory });
  const from = join(directory, 'figures');
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  for (const body of ['man', 'woman']) for (const size of ['', '.half']) {
    const figure = JSON.parse(readFileSync(join(from, body, `${body}${size}.figure.json`), 'utf8'));
    // A picture is named by its content, so that browsers may keep it for good.
    const named = (file) => {
      const name = `${createHash('sha256').update(readFileSync(join(from, body, file))).digest('hex').slice(0, 16)}.png`;
      cpSync(join(from, body, file), join(out, name));
      return name;
    };
    for (const sheet of figure.sheets) for (const part of ['color', 'guide', 'relief']) if (sheet[part] !== undefined) sheet[part] = named(sheet[part]);
    writeFileSync(join(out, `${body}${size}.json`), JSON.stringify(figure));
  }
  cpSync(join(from, 'outfits.json'), join(out, 'outfits.json'));

  const title = `Credits and licences of the pictures of people, from content release ${VERSION}`;
  const texts = ['COPYING', 'credits.md'].map((file) => `==== figures/${file} ====\n\n${readFileSync(join(from, file), 'utf8').trim()}\n`);
  const file = join(art, 'credits.txt');
  // Those of an earlier run go.
  const others = existsSync(file) ? readFileSync(file, 'utf8').split('\nCredits and licences of the pictures of people')[0] : '';
  mkdirSync(art, { recursive: true });
  writeFileSync(file, `${others}\n${title}\nhttps://github.com/atrinik/content\n\n${texts.join('\n')}`);
} finally {
  rmSync(directory, { recursive: true });
}
