# release-workflows

The release workflow and the semantic-release configuration shared by the stefgo
projects. A project calls the two workflows here and carries no release tooling of its own.

## What a release is

- It is started by hand, in the project's **Actions** tab, with two inputs.
- It comes from `main` (a stable version) or from `dev` (a beta, `x.y.z-beta.n`, published
  as a prerelease). No other branch may release.
- Its notes have a hand-written part, and that part is mandatory.

| Input | Values | Meaning |
|---|---|---|
| `dry_run` | on (default) / off | Shows the next version and the complete notes in the run's summary. Changes nothing. |
| `bump` | `auto` (default), `patch`, `minor`, `major` | `auto` reads the commit types. Any other value is the step that is taken, whatever the commits say. |

With `auto`, `feat` raises the minor position and `fix`, `perf` and `revert` the patch
position; every other type releases nothing. A `BREAKING CHANGE:` footer raises the minor
position in an application and the major position in a library (the `breaking` input of the
called workflow). A step chosen by hand may be lower than what `auto` would take, and it
releases when `auto` would find nothing to release.

## The notes

A release is described in three parts:

1. **`.release/next.md`** — written by hand: what is new, why it matters, what an upgrade
   needs. It is placed directly below the version heading. A release with nothing in this
   file is refused, in the dry run already. Text inside an HTML comment is not published.
2. **The list of commits** — generated, in this order: breaking changes, features, bug
   fixes, performance, reverts, dependencies (`build(deps)`).
3. **`.release/footer.md`** — optional, the same for every release of a project: how to
   install it, where the image is. `{{version}}` and `{{tag}}` are filled in. It appears on
   the release page only, not in `CHANGELOG.md`.

A beta uses `.release/next.md` and leaves it as it is, so the text grows from the first
beta to the stable release. The stable release empties the file again and removes the
entries of its betas from `CHANGELOG.md`; the betas remain on the releases page.

## main and dev

semantic-release finds a version through the tags its branch contains, so the two branches
have to contain each other's releases. Three rules follow, and each is checked:

- **`dev` is merged into `main` with its history** — no squash, no rebase. A stable release
  is refused when a beta of the same or a lower version is not part of `main`. A beta of a
  higher version only raises a warning: that is what a fix released ahead of `dev` looks like.
- **`main` is merged back into `dev`** before the next beta. A beta is refused while the
  last stable version is not part of `dev`.
- After a stable release the workflow fast-forwards `dev` to the release commit itself, if
  `dev` has nothing `main` lacks. Otherwise it says so and leaves `dev` alone.

The check cannot see a squash whose beta was of a higher version than the one being
released; the warning is all it can give there.

## When a release stops halfway

A release is made in this order: the commit, the tag, the npm package (libraries), the
GitHub release, the image. The commit and the tag cannot be taken back by the workflow, so a
failure in between leaves a part of the release behind. The run then says in its summary
what exists and gives the commands that finish it, filled in for the project.

**Do not use "Re-run failed jobs", and do not force a version with `bump`.** A re-run takes
the old commit and finds nothing to release; a forced step makes a second version and leaves
the first without a release.

Should the run not have got as far as its summary, look for the commit
`chore(release): x.y.z` on the branch, for the tag and for the release, drafts included:

| What exists | What to do |
|---|---|
| Neither commit nor tag | Fix the cause and start the release again. |
| The commit, no tag | `git revert` the release commit, push, start the release again. The revert brings `.release/next.md` back, and the version stays the same. |
| The tag, no release | `gh release create <tag> --verify-tag --notes-file <file>`, with the files of `release_assets` and, for a beta, `--prerelease --latest=false`. Then the rest below. |
| The tag and a draft | Delete the draft, the tag stays. Then as without a release. |
| The tag and the release | Only the rest below. |

The rest, as far as it applies and is missing:

- **Library:** check out the tag, `npm ci`, `npm publish --tag latest` (`--tag beta` for a
  beta). This needs a token that may write packages.
- **Image:** `gh workflow run build.yml --ref <tag>`. If a newer version is out already,
  see afterwards that `latest` still means that one: [Image tags](#image-tags).
- **Stable version:** bring `dev` up to the release commit, or merge `main` into it.

The run keeps the notes as the artifact `release-notes` and what was built as
`release-build`, both for seven days. After that the notes are in `CHANGELOG.md`.

## Using it in a project

`.github/workflows/release.yml` of the project:

```yaml
name: Create Release

on:
    workflow_dispatch:
        inputs:
            dry_run:
                description: "Dry run -- shows the next version and its notes, changes nothing"
                type: boolean
                default: true
            bump:
                description: "Version step"
                type: choice
                options: [auto, patch, minor, major]
                default: auto

concurrency:
    group: release-${{ github.ref }}
    cancel-in-progress: false

jobs:
    preflight:
        uses: stefgo/release-workflows/.github/workflows/preflight.yml@v1
        permissions:
            contents: read

    checks:
        needs: preflight
        uses: ./.github/workflows/ci.yml

    release:
        needs: checks
        uses: stefgo/release-workflows/.github/workflows/release.yml@v1
        permissions:
            contents: write # tag, release, CHANGELOG/package.json commit
            actions: write # only with build_workflow
        with:
            dry_run: ${{ inputs.dry_run }}
            bump: ${{ inputs.bump }}
            build_workflow: build.yml
```

The release job needs `contents: write`, with `build_workflow` also `actions: write`, and
with `npm_publish` also `packages: write`. Nothing else: it writes no comments and no
issues.

What differs between projects is an input of the called workflow:

| Input | For | Meaning |
|---|---|---|
| `breaking` | all | What a `BREAKING CHANGE:` footer raises with `bump: auto`: `minor` (default, applications) or `major` (libraries). |
| `build_workflow` | images | A workflow of the project that is started on the new tag and waited for. |
| `npm_publish` | libraries | Publishes the package to the registry of its `publishConfig`; a beta goes to the `beta` dist-tag. |
| `version_files` | Home Assistant | JSON files besides the root `package.json` that carry the version, such as `manifest.json`. |
| `build_command` | Home Assistant | Builds what is attached, with the version already written; see [The build](#the-build). |
| `release_assets` | Home Assistant | Files attached to the GitHub release: plain paths, no patterns. |
| `release_name` | Home Assistant | Title of the release, such as `Log Notifier {{version}}`; the tag without it. |

### The build

What a build runs is code from elsewhere: the npm packages of the project and their
install scripts. It therefore runs in a job of its own that may only read, never next to
the token that pushes to `main`. A project with `build_command` or `npm_publish` has
three jobs: *Version* finds the next version, *Build* writes it into the version files
and builds, and *Release* takes over the files of `release_assets` -- in a library
`dist` -- and nothing else. A library is published without npm scripts; `npm ci` and
`prepublishOnly` have run in the build. The dry run builds as well.

A token that may push to a protected `main` can be passed as the secret `release_token`;
without it the workflow uses `GITHUB_TOKEN`.

Next to it the project needs `.release/next.md` (start from
[`templates/next.md`](templates/next.md)) and, if it wants one, `.release/footer.md`. It
needs no `release` entry in `package.json` and none of the semantic-release packages.

### Image tags

`latest` belongs to the newest stable version and `1.3` to the newest of 1.3, also when an
older tag is built again. The action `newest-tag` compares the tag being built with all
version tags of the project; the job that publishes the image asks it right before the tags
are computed:

```yaml
- name: Compare with the other versions
  id: newest
  uses: stefgo/release-workflows/newest-tag@v1

- name: Extract Docker metadata
  uses: docker/metadata-action@v6
  with:
      images: ${{ env.IMAGE }}
      # Off, or the action sets latest for every stable tag by itself.
      flavor: latest=false
      tags: |
          type=semver,pattern={{version}}
          type=semver,pattern={{major}}.{{minor}},enable=${{ steps.newest.outputs.minor }}
          type=raw,value=latest,enable=${{ steps.newest.outputs.latest }}
```

If the tags cannot be read, the job fails and nothing is tagged.

A build on a tag uses the `build.yml` of that tag. One from before the project asked
`newest-tag` still moves `latest` back. To repair that, build the newest version again:
`gh workflow run build.yml --ref <newest tag>`. To compare, both lines must show the same
digest:

```bash
docker buildx imagetools inspect <image>:latest | grep -m1 Digest
docker buildx imagetools inspect <image>:<newest version> | grep -m1 Digest
```

## Changing this repository

`npm test` runs the tests. Whole releases are among them: the real semantic-release, on a
throwaway repository and against a server that answers for GitHub and npm
([`testing/project.mjs`](testing/project.mjs)). The shell steps are taken from `release.yml`
itself, and the tests hold what must not be loosened by accident: the build may only read, and
a release that stops halfway is explained. What only GitHub can show -- how it applies the
permissions and conditions, what one job hands to the next -- takes a dry run in a project
after `v1` is moved.

The projects call `@v1`, the action `newest-tag` included, and both workflows check this
repository out at `v1` as well. A change reaches them when the tag is moved:

```bash
git tag -f v1 && git push -f origin v1
```

Move it only for a change every project can take unchanged. Anything else is a `v2`: a new
tag, and the `ref:` of the two tooling checkouts changed along with it.
