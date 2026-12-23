/**
 * Only the title of a merge says that something breaks. This stands for no words
 * at all, so nothing in a description does: Dependabot quotes the release notes of
 * others there. An empty list would take every row of a table for such a note.
 */
const parserOpts = { noteKeywords: ['(?!)'] };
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
    ['@semantic-release/github', { successCommentCondition: false, failCommentCondition: false, releasedLabels: false }],
  ],
};
