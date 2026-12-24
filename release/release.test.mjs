import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import config from './release.config.mjs';
import { getLogger, resolveConfig, resolveEnvCi } from '@semantic-release/core';
import { semanticRelease } from './semantic.mjs';

const sink = new Writable({ write(_chunk, _encoding, done) { done(); } });
const read = (file) => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'));

/** What a merge with this title and body on top of v1.4.0, or of nothing, would release. */
async function planned(title, body = '', { tagged = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'web-client-release-'));
  const [remote, cwd] = [join(root, 'remote.git'), join(root, 'source')];
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(NODE_TEST_|GITHUB_|GH_|CI$)/.test(key)));
  for (const who of ['AUTHOR', 'COMMITTER']) Object.assign(env, { [`GIT_${who}_NAME`]: 'Test', [`GIT_${who}_EMAIL`]: 'test@example.invalid' });
  const git = (...args) => execFileSync('git', args, { cwd, env, stdio: 'pipe' });
  try {
    execFileSync('git', ['init', '-q', '--bare', '--initial-branch=main', remote], { env });
    execFileSync('git', ['clone', '-q', remote, cwd], { env, stdio: 'pipe' });
    git('commit', '-q', '--allow-empty', '-m', 'Initial commit');
    if (tagged) git('tag', 'v1.4.0');
    git('commit', '-q', '--allow-empty', '-m', `${title}\n\n${body}`);
    git('push', '-q', '--tags', 'origin', 'main');
    // Everything as in a release, except for the plugin that talks to GitHub.
    const result = await semanticRelease(
      { ...config, repositoryUrl: pathToFileURL(remote).href, plugins: config.plugins.slice(0, -1), ci: false, dryRun: true },
      { cwd, env, stdout: sink, stderr: sink },
    );
    return result && result.nextRelease;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('the first release is 1.0.0', async () => {
  assert.equal((await planned('feat(web): add chat', '', { tagged: false })).version, '1.0.0');
});

test('every merge is a version of its own, and its notes name it', async () => {
  for (const [title, section] of [
    ['feat(web): add chat (#4)', 'Features'], ['fix(web): keep the ground steady (#27)', 'Bug Fixes'],
    ['docs(deploy): say how bans work (#16)', 'Documentation'], ['chore(deps): Bump the "monthly" group (#11)', 'Upkeep'],
    ['revert(deploy): no previews of branches (#14)', 'Reverts'],
  ]) {
    const { version, notes } = await planned(title);
    assert.equal(version, '1.5.0', title);
    assert.match(notes, new RegExp(`### ${section}\n`), title);
    assert.ok(notes.includes(title.replace(/^.*?: /, '').replace(/ \(#\d+\)$/, '')), title);
  }
});

test('an exclamation mark in the title is a breaking change, words in the description are not', async () => {
  const breaking = await planned('feat(gateway)!: need the new mux version');
  assert.equal(breaking.version, '2.0.0');
  assert.match(breaking.notes, /BREAKING CHANGES/);
  for (const body of [
    // As Dependabot quotes it from the release notes of others.
    'BREAKING CHANGE: drop Node 24\n\nBREAKING-CHANGE: and more',
    '(?!): of the setting itself\n\nFixes #77, closes other/project#78 and #79',
    ':bookmark: chore(release): v1',
    '-notes-\nabc\n-type-\nabc',
    '| Place | Frame |\n|---|---|\n| Inn | 3 ms |\n\n* a point\n\n  indented: text',
  ]) {
    const { version, notes } = await planned('chore(deps): Bump vite', body);
    assert.equal(version, '1.5.0', body);
    assert.doesNotMatch(notes, /BREAKING|#7[789]|closes|references/i, body);
  }
});

test('a release runs with this configuration, and with the pinned plugins', async () => {
  const [cwd, env] = [import.meta.dirname, {}];
  const context = { cwd, env, stdout: sink, stderr: sink, envCi: resolveEnvCi({ cwd, env }), logger: getLogger({ stdout: sink, stderr: sink }) };
  const { options } = await resolveConfig(context, {}, { buildPlugins: true });
  for (const key of ['branches', 'repositoryUrl', 'tagFormat', 'plugins']) assert.deepEqual(options[key], config[key], key);
  // The engine prefers copies of its own, which other versions would give it.
  const nested = Object.keys(read('package-lock.json').packages).filter((path) => /core\/node_modules\/(@semantic-release|conventional-)/.test(path));
  assert.deepEqual(nested, [], 'pin the versions that @semantic-release/core uses');
});

test('the token of the workflow gets a login that GitHub takes from it', async () => {
  const workflow = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8');
  const names = [...workflow.matchAll(/(\w+): \$\{\{ github\.token \}\}/g)].map(([, name]) => name);
  assert.equal(names.length, 1);
  const { default: address } = await import('./node_modules/@semantic-release/core/lib/get-git-auth-url.js');
  const env = { PATH: process.env.PATH, GITHUB_ACTION: 'run', GIT_TERMINAL_PROMPT: '0', [names[0]]: 'token' };
  // Nobody answers there, as GitHub takes no push without a login.
  const context = { cwd: import.meta.dirname, env, branch: { name: 'main' }, options: { repositoryUrl: 'https://127.0.0.1:1/atrinik/web-client.git' } };
  assert.equal(await address(context), 'https://x-access-token:token@127.0.0.1:1/atrinik/web-client.git');
});

test('a release writes no comments, issues or labels, for which the workflow has no permission', () => {
  const [name, { assets: _, ...options }] = config.plugins.at(-1);
  assert.equal(name, '@semantic-release/github');
  assert.deepEqual(options, { successCommentCondition: false, failCommentCondition: false, releasedLabels: false });
});

test('the release has the file that the workflow fetches', () => {
  const [, { assets }] = config.plugins.at(-1);
  const workflow = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8');
  assert.equal(assets.length, 1);
  assert.ok(workflow.includes('path: release/assets\n'));
  assert.ok(workflow.includes(`test -s ${assets[0]}\n`));
  assert.ok(workflow.includes(`path: web/dist-watch/${assets[0].split('/').at(-1)}\n`));
});

test('neither the npm CLI nor the package that brings it is installed', () => {
  const unwanted = Object.keys(read('package-lock.json').packages).filter((path) => /(^|\/)node_modules\/(npm|semantic-release)$/.test(path));
  assert.deepEqual(unwanted, [], 'make package-lock.json again with the setting in .npmrc');
});
