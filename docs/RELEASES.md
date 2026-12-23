# Releases

Every merge to `main` is a version. `.github/workflows/release.yml` runs
semantic-release, which gives the merged commit a tag such as `v1.4.0` and a
[GitHub release](https://github.com/atrinik/web-client/releases) with notes.
Nobody picks a number or writes a changelog. The first version is 1.0.0.

The pull request's title decides, because it becomes the commit:

| Title | Version after 1.4.0 |
|---|---|
| `feat(web)!: ...`, with an exclamation mark: something that worked has to be changed by whoever uses it, such as a gateway with a new mux version | 2.0.0 |
| any other type: `feat`, `fix`, `perf`, `docs`, `chore`, ... | 1.5.0 |

The description decides nothing. In particular `BREAKING CHANGE:` there is
ignored, because Dependabot quotes the release notes of others.

The release does not deploy. Cloudflare builds the same commit by itself
([DEPLOYMENT.md](DEPLOYMENT.md)).

## When merges come close together

A release is made only for the newest commit of `main`. If another merge
arrives before the first one has its version, the two share the version of the
later one.

## When a release fails

The site is not affected, and the next merge releases what is missing. To do it
sooner, run **Semantic Release** again under Actions (Run workflow). If the tag
is there and only the GitHub release is missing, the workflow has nothing left to
do; `gh release create vVERSION --verify-tag --generate-notes` makes it.

Release tags cannot be moved or deleted. To take a change back, revert it in a
new pull request, which gets the next version.

## The tools

`release/` holds the configuration, the pinned tools and their tests:

```sh
cd release && npm ci --ignore-scripts && npm test
```

The workflow uses its own token, which may write tags and releases
(`contents: write`) and nothing else, so the release leaves no comments or
labels on pull requests.
