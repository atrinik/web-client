import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
/** The folders that belong to one kind of server each. */
const PARTS = ['classic', 'atrinik'];
/** The one file that loads them. */
const REGISTRY = 'src/servers.ts';

/** Every path in quotes, so that it does not matter how something is imported, or what stands around it. */
const paths = (source: string): string[] => [...source.matchAll(/['"`](\.{0,2}\/[^'"`\n]*)['"`]/g)].map(([, path]) => path!);

/** The paths in the files of a folder that lead into the part of a server, except from that part itself. */
function crossings(folder: string): string[] {
  const files = readdirSync(resolve(root, folder), { recursive: true, encoding: 'utf8' }).filter((name) => /\.tsx?$/.test(name)).map((name) => `${folder}/${name}`);
  assert.ok(files.length > 10, `${folder} has files`);
  return files.flatMap((file) => paths(readFileSync(resolve(root, file), 'utf8')).flatMap((path) => {
    const to = relative(root, path.startsWith('/') ? resolve(root, `.${path}`) : resolve(root, dirname(file), path));
    const part = PARTS.find((name) => to === `src/${name}` || to.startsWith(`src/${name}/`) || to === `test/${name}` || to.startsWith(`test/${name}/`));
    return part === undefined || file.startsWith(`${folder}/${part}/`) ? [] : [`${file} imports ${to}`];
  }));
}

test('the shared code does not know the parts for single servers', () => {
  assert.deepEqual(crossings('src'), PARTS.map((name) => `${REGISTRY} imports src/${name}/index.ts`));
  const registry = readFileSync(resolve(root, REGISTRY), 'utf8');
  for (const name of PARTS) assert.ok(registry.includes(`() => import('./${name}/index.ts')`), 'and loads one only when it is needed');
});

test('the tests of shared code do not need such a part either', () => {
  assert.deepEqual(crossings('test'), []);
});

test('every way to import is found', () => {
  const source = `import './a.css';\nimport { b /* the player's; */ } from './b.ts';\nimport type { C,\n  D } from "../c.ts";\nexport * from './d.ts';\nconst e = import(/* so */ './e.ts');
type F = import('/src/f.ts').F;\nnew URL('./g.ts', import.meta.url);\nimport.meta.glob('./h/*.ts');\n`;
  assert.deepEqual(paths(source), ['./a.css', './b.ts', '../c.ts', './d.ts', './e.ts', '/src/f.ts', './g.ts', './h/*.ts']);
});
