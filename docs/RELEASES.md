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

The description decides neither the number nor the notes. In particular
`BREAKING CHANGE:` there is ignored, because Dependabot quotes the release notes
of others. Only markers that skip a release still work there; see below.

Each release has one file, `atrinik-watch.tar.gz`: the scene for other pages
([WATCH.md](WATCH.md)). A job of its own builds it, without the token that writes.
If that fails there is no release, as below.

The release does not deploy. Cloudflare builds the same commit by itself
([DEPLOYMENT.md](DEPLOYMENT.md)).

## When merges come close together

A release is made only for the newest commit of `main`. If another merge
arrives before the first one has its version, the two share the version of the
later one.

## When a release fails

The site is deployed all the same.

- **No tag:** the next merge gets a version that covers this one too. To do it
  sooner, run **Semantic Release** again under Actions (Run workflow).
- **A tag, but no GitHub release, or only a draft of one:** the workflow has nothing
  left to do. Take `atrinik-watch.tar.gz` from the run's artifact `watch`, which is
  kept for 7 days, or build it from the tag ([WATCH.md](WATCH.md)). Delete the draft
  if there is one, but not the tag. Then
  `gh release create vVERSION --verify-tag --generate-notes atrinik-watch.tar.gz`
  makes the release.
- **No run at all:** the description contains `[skip ci]` or a variant of it,
  perhaps quoted by Dependabot, and GitHub starts nothing. Run the workflow by
  hand, and look whether Cloudflare deployed the site.
- **A run that releases nothing:** with `[skip release]` or `[release skip]` in
  the description, the merge has no version until the next one.

Release tags cannot be moved or deleted. To take a change back, revert it in a
new pull request, which gets the next version.

## The tools

`release/` holds the configuration, the pinned tools and their tests:

```sh
cd release && npm ci --ignore-scripts && npm test
```

The workflow uses its own token with `contents: write`, for the tag and the
release. It has no other permission, so the release leaves no comments or labels
on pull requests. Rulesets keep it from changing `main` or an existing tag.
