/**
 * Only the title of a merge counts, because Dependabot quotes the release notes of
 * others in the description. So no words there announce that something breaks, no
 * number is a reference and no line names a field. The first matches nothing; with
 * an empty list, a line that begins with a colon would be an announcement.
 */
const parserOpts = { noteKeywords: [/(?!)/], issuePrefixes: null, fieldPattern: null };
const preset = 'conventionalcommits';

const section = (name, ...types) => types.map((type) => ({ type, section: name }));

export default {
  branches: ['main'],
  repositoryUrl: 'https://github.com/atrinik/web-client.git',
  tagFormat: 'v${version}',
  plugins: [
    ['@semantic-release/commit-analyzer', {
      preset, parserOpts, releaseRules: [{ breaking: true, release: 'major' }, { type: '*', release: 'minor' }],
    }],
    ['@semantic-release/release-notes-generator', {
      preset, parserOpts,
      presetConfig: {
        types: [
          ...section('Features', 'feat'), ...section('Bug Fixes', 'fix'), ...section('Performance Improvements', 'perf'),
          ...section('Reverts', 'revert'), ...section('Documentation', 'docs'),
          ...section('Upkeep', 'refactor', 'test', 'build', 'ci', 'chore', 'style'),
        ],
      },
    }],
    // No comments, issues or labels: the workflow may write tags and releases only.
    ['@semantic-release/github', {
      // docs/WATCH.md
      assets: ['assets/atrinik-watch.tar.gz'],
      successCommentCondition: false, failCommentCondition: false, releasedLabels: false,
    }],
  ],
};
