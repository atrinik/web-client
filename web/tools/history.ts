/**
 * Gives a build its version and the list of what changed for players, from the
 * tags and titles on `main` (docs/RELEASES.md). Asks with Git only: GitHub's API
 * allows few questions without a token, and the build has none.
 */
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import type { Plugin } from 'vite';
import type { Change, Changelog, Kind } from '../src/net/changelog.ts';

const REPOSITORY = 'https://github.com/atrinik/web-client.git';
/** How long a deployment waits for its release, which takes less than a minute when all is well. */
const WAIT_MS = 4 * 60_000;
const ASK_MS = 5000;
/** Enough for months; the page links to the rest. */
const CHANGES = 200;

type Git = (...args: string[]) => Promise<string>;
const run = promisify(execFile);
const gitIn = (cwd: string): Git => async (...args) =>
  (await run('git', args, { cwd, timeout: 60_000, maxBuffer: 64 << 20, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', TZ: 'UTC' } })).stdout;

export const LOG = ['log', '--first-parent', '--decorate=short', '--decorate-refs=refs/tags/v*', '--date=format-local:%Y-%m-%d', '--format=%H%x09%cd%x09%D%x09%s'];
const KINDS: Readonly<Record<string, Kind>> = { feat: 'new', perf: 'better', fix: 'fixed', revert: 'undone' };

/** What a title tells players, if anything: only what changes the page is for them. */
export function changeOf(title: string): Pick<Change, 'kind' | 'text'> | undefined {
  const [, type, scope = 'web', text] = /^([a-z]+)(?:\(([^)]*)\))?!?: (.+?)(?: \(#\d+\))?$/.exec(title.replace(/[\p{Cc}\p{Cf}]/gu, ' ')) ?? [];
  if (type === undefined || text === undefined || scope !== 'web' || !Object.hasOwn(KINDS, type)) return undefined;
  return { kind: KINDS[type]!, text: text.charAt(0).toUpperCase() + text.slice(1) };
}

/** Reads the output of LOG, the newest commit first. */
export function changelogOf(log: string): Changelog {
  const changes: Change[] = [];
  /** Of the commit at hand: the tag on it, or else on the next newer one. */
  let release = '';
  let [first, latest] = ['', ''];
  for (const line of log.split('\n')) {
    const [sha, date, names, ...title] = line.split('\t');
    if (!sha || !date || names === undefined) continue;
    const tag = /(?:^|, )tag: v(\d+\.\d+\.\d+)(?=,|$)/.exec(names)?.[1];
    if (first === '') first = tag ?? sha.slice(0, 7);
    latest ||= tag ?? '';
    release = tag ?? release;
    const change = changeOf(title.join('\t'));
    if (change && changes.length < CHANGES) changes.push({ release, date, ...change });
  }
  // A commit without a release of its own is named after the one before it.
  return { version: latest === '' || first === latest ? first : `${latest}+${first}`, changes };
}

/**
 * Waits until the commit that is deployed has its tag, which another workflow
 * makes at the same time. Gives up where none is to come: when `main` has moved
 * on, so that this commit is soon replaced, before the first release, and after
 * a while, because a failed release must not keep a repair from the players.
 */
export async function released(commit: string, ask: () => Promise<string>, pause: () => Promise<boolean>): Promise<string> {
  for (;;) {
    try {
      const refs = (await ask()).split('\n').map((line) => line.split('\t'));
      const tags = refs.filter(([, name]) => name?.startsWith('refs/tags/v'));
      if (tags.some(([sha]) => sha === commit)) return 'released';
      if (tags.length === 0) return 'there are no releases yet';
      if (refs.some(([sha, name]) => name === 'refs/heads/main' && sha !== commit)) return 'main has a newer commit';
    } catch { /* GitHub may answer the next time. */ }
    if (!await pause()) return 'gave up waiting for the release';
  }
}

/** For the build that is deployed. Cloudflare checks out the one commit without its history, so this gets it, without any files. */
async function deployed(commit: string): Promise<Changelog> {
  const directory = await mkdtemp(join(tmpdir(), 'atrinik-history-'));
  try {
    const git = gitIn(directory);
    const until = Date.now() + WAIT_MS;
    console.log(`Release of ${commit.slice(0, 7)}: ${await released(commit,
      () => git('ls-remote', REPOSITORY, 'refs/heads/main', 'refs/tags/v*'),
      async () => Date.now() < until && sleep(ASK_MS, true))}`);
    for (let tries = 3; ; await sleep(ASK_MS)) {
      try {
        await git('clone', '--quiet', '--bare', '--filter=tree:0', '--single-branch', '--branch=main', REPOSITORY, 'main.git');
        break;
      } catch (error) {
        if (--tries === 0) throw error;
      }
    }
    return changelogOf(await gitIn(join(directory, 'main.git'))(...LOG, commit));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function changelog(): Promise<Changelog> {
  const { WORKERS_CI, WORKERS_CI_COMMIT_SHA: commit } = process.env;
  if (WORKERS_CI && commit) {
    try {
      return await deployed(commit);
    } catch (error) {
      console.warn('The history could not be fetched, so the list lacks what came before:', error);
    }
  }
  try {
    return changelogOf(await gitIn(import.meta.dirname)(...LOG));
  } catch {
    return { version: commit?.slice(0, 7) ?? 'unknown', changes: [] }; // not from a checkout
  }
}

/**
 * Puts the version into the page, and the list beside it. Not into the scripts:
 * their names would change with every merge, and players would be told of a new
 * version that has nothing new for them (src/net/version.ts).
 */
export function versioned(): Plugin {
  let log: Changelog;
  return {
    name: 'atrinik-version',
    async configResolved() { log = await changelog(); },
    transformIndexHtml: () => [{ tag: 'meta', attrs: { name: 'version', content: log.version }, injectTo: 'head' }],
    generateBundle() { this.emitFile({ type: 'asset', fileName: 'changelog.json', source: JSON.stringify(log) }); },
    configureServer({ middlewares }) {
      middlewares.use('/changelog.json', (_, response) => { response.setHeader('Content-Type', 'application/json').end(JSON.stringify(log)); });
    },
  };
}
