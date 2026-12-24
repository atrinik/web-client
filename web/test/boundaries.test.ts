import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
/** The folders that belong to one kind of server each. */
const PARTS = ['classic'];
/** The one file that loads them. */
const REGISTRY = 'src/servers.ts';

/** What a file imports, types too, whichever way it is written. */
const imports = (source: string): string[] => [
  ...source.matchAll(/\b(?:import|export)\b[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/g),
  ...source.matchAll(/\bimport\s*(?:\(\s*)?['"`]([^'"`]+)['"`]/g),
].map(([, path]) => path!);

/** The imports of the files in a folder that lead into the part of a server, except from that part itself. */
function crossings(folder: string): string[] {
  const files = readdirSync(resolve(root, folder), { recursive: true, encoding: 'utf8' }).filter((name) => /\.tsx?$/.test(name)).map((name) => `${folder}/${name}`);
  assert.ok(files.length > 10, `${folder} has files`);
  return files.flatMap((file) => imports(readFileSync(resolve(root, file), 'utf8')).filter((path) => path.startsWith('.')).flatMap((path) => {
    const to = relative(root, resolve(root, dirname(file), path));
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
  const source = `import './a.css';\nimport { b } from './b.ts';\nimport type { C,\n  D } from "./c.ts";\nexport * from './d.ts';\nconst e = import('./e.ts');\ntype F = import('./f.ts').F;\n`;
  assert.deepEqual(imports(source).sort(), ['./a.css', './b.ts', './c.ts', './d.ts', './e.ts', './f.ts']);
});
