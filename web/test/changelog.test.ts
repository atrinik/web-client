import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { days } from '../src/net/changelog.ts';
import { differs, filesOf } from '../src/net/version.ts';
import { changelogOf, changeOf, LOG, released } from '../tools/history.ts';

const sha = (digit: number) => String(digit).repeat(40);
const line = (digit: number, date: string, names: string, title: string) => `${sha(digit)}\t${date}\t${names}\t${title}\n`;

test('a title tells players what changed for them, and nothing about upkeep', () => {
  assert.deepEqual(changeOf('feat(web): show what is worn (#20)'), { kind: 'new', text: 'Show what is worn' });
  assert.deepEqual(changeOf('fix(web)!: keep the ground steady'), { kind: 'fixed', text: 'Keep the ground steady' });
  assert.deepEqual(changeOf('perf: walk faster'), { kind: 'better', text: 'Walk faster' });
  assert.deepEqual(changeOf('revert(web): the round fog (#40)'), { kind: 'undone', text: 'The round fog' });
  for (const title of ['chore(deps): Bump vite', 'ci: release', 'docs(web): x', 'feat(deploy): previews', 'fix(gateway): y', 'constructor: z', 'Initial commit', 'feat(web):']) {
    assert.equal(changeOf(title), undefined, title);
  }
});

test('a title stays plain text, without characters that cannot be seen', () => {
  assert.equal(changeOf('feat(web): <b>bold</b> &amp; [link](x)')?.text, '<b>bold</b> &amp; [link](x)');
  assert.equal(changeOf('feat(web): a\u202eb\u0007c')?.text, 'A b c');
});

test('every change belongs to the release that brought it', () => {
  const log = line(5, '2026-12-24', 'tag: v1.2.0', 'fix(web): e (#5)') + line(4, '2026-12-24', '', 'feat(web): d')
    + line(3, '2026-12-23', 'tag: v1.1.0', 'docs: c') + line(2, '2026-12-23', 'tag: v1.0.0, tag: v1.0.0-old', 'feat: b\twith a tab') + line(1, '2026-12-22', '', 'feat(web): a');
  const { version, changes } = changelogOf(log);
  assert.equal(version, '1.2.0');
  assert.deepEqual(changes.map(({ release, text }) => [release, text]), [['1.2.0', 'E'], ['1.2.0', 'D'], ['1.0.0', 'B with a tab'], ['1.0.0', 'A']]);
});

test('Git tells it in the form that is read here', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'web-client-history-'));
  const env = { ...process.env, TZ: 'UTC', GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.invalid', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.invalid', GIT_COMMITTER_DATE: '2026-12-23T23:30:00-06:00' };
  const git = (...args: string[]) => execFileSync('git', args, { cwd, env, encoding: 'utf8' });
  try {
    git('init', '-q', '--initial-branch=main');
    git('commit', '-q', '--allow-empty', '-m', 'feat(web): add chat (#4)\n\nfix(web): not a title');
    git('tag', '-a', 'v1.0.0', '-m', 'annotated');
    git('commit', '-q', '--allow-empty', '-m', 'fix(web): keep the ground steady');
    git('tag', 'v1.1.0');
    git('tag', 'vnext');
    assert.deepEqual(changelogOf(git(...LOG)), {
      version: '1.1.0',
      changes: [
        { release: '1.1.0', date: '2026-12-24', kind: 'fixed', text: 'Keep the ground steady' },
        { release: '1.0.0', date: '2026-12-24', kind: 'new', text: 'Add chat' },
      ],
    });
  } finally {
    rmSync(cwd, { recursive: true });
  }
});

test('a commit without a release is named after the last one and itself', () => {
  const old = line(2, '2026-12-23', 'tag: v1.4.0', 'feat(web): b');
  const { version, changes } = changelogOf(line(3, '2026-12-24', '', 'fix(web): c') + old);
  assert.equal(version, '1.4.0+3333333');
  assert.deepEqual(changes.map(({ release }) => release), ['', '1.4.0']);
  assert.equal(changelogOf(line(1, '2026-12-23', '', 'feat: a')).version, '1111111', 'before the first release');
});

test('the list goes by day', () => {
  const change = (release: string, date: string, kind: 'new' | 'fixed', text: string) => ({ release, date, kind, text });
  assert.deepEqual(days([change('', '2026-12-24', 'fixed', 'E'), change('1.2.0', '2026-12-24', 'new', 'D'), change('1.1.0', '2026-12-24', 'fixed', 'C'), change('1.0.0', '2026-12-23', 'new', 'A')]), [
    { date: '2026-12-24', releases: ['1.2.0', '1.1.0'], parts: [{ title: 'New', texts: ['D'] }, { title: 'Fixed', texts: ['E', 'C'] }] },
    { date: '2026-12-23', releases: ['1.0.0'], parts: [{ title: 'New', texts: ['A'] }] },
  ]);
});

test('a deployment waits for the tag of its commit, and only while one can come', async () => {
  const main = (digit: number) => `${sha(digit)}\trefs/heads/main\n`;
  const tag = (digit: number, name: string) => `${sha(digit)}\trefs/tags/${name}\n`;
  /** Asks until the answers or the time run out; '' stands for no answer. */
  const wait = async (...answers: string[]) => {
    let asked = 0;
    const why = await released(sha(2), async () => {
      const answer = answers[Math.min(asked++, answers.length - 1)]!;
      if (answer === '') throw new Error('offline');
      return answer;
    }, async () => asked < 9);
    return [why, asked];
  };
  const before = main(2) + tag(1, 'v1.0.0');
  assert.deepEqual(await wait(before, '', before, before + tag(2, 'v1.1.0')), ['released', 4]);
  assert.deepEqual(await wait(main(3) + tag(2, 'v1.1.0')), ['released', 1], 'built again later');
  assert.deepEqual(await wait(before, main(3) + tag(1, 'v1.0.0')), ['main has a newer commit', 2]);
  assert.deepEqual(await wait(main(2)), ['there are no releases yet', 1]);
  assert.deepEqual(await wait(before), ['gave up waiting for the release', 9], 'the release failed');
  assert.deepEqual(await wait(''), ['gave up waiting for the release', 9], 'GitHub is away');
});

test('a merge that changes only the version is not a new version for a page that is open', () => {
  const page = (version: string) => `<meta name="version" content="${version}"><script type="module" src="/assets/index-A.js"></script>`;
  assert.equal(differs(filesOf(page('1.4.0')), page('1.5.0')), false);
});
