// What to do about a release that stopped halfway. semantic-release commits
// and tags first and publishes afterwards, and neither can be taken back from
// the workflow -- so it says what exists and gives the commands for the rest.
// Pure functions; rescue.mjs asks GitHub and prints.

import { BETA_BRANCH, STABLE_BRANCH } from "./checks.mjs";

export const README = "https://github.com/stefgo/release-workflows#when-a-release-stops-halfway";
const IMAGE_TAGS = "https://github.com/stefgo/release-workflows#image-tags";
export const NOTES_ARTIFACT = "release-notes";
export const NOTES_FILE = "notes.md";
export const BUILD_ARTIFACT = "release-build";

function quote(word) {
    return /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`;
}

function createRelease({ repo, runId, tag, title, assets, notesSaved }) {
    const flags = tag.includes("-") ? "--prerelease --latest=false" : "--latest";
    const files = [`rescue/${NOTES_FILE}`, ...assets.map((asset) => `rescue/${asset}`)].map(quote);
    const commands = [
        `gh run download ${runId} -R ${repo} -n ${NOTES_ARTIFACT} -D rescue`,
        ...(assets.length > 0 ? [`gh run download ${runId} -R ${repo} -n ${BUILD_ARTIFACT} -D rescue`] : []),
        `gh release create ${tag} -R ${repo} --verify-tag ${flags} --title ${quote(title || tag)} --notes-file ${files.join(" ")}`,
    ];
    if (notesSaved) return { text: "Create the GitHub release:", commands };
    return {
        text: `Create the GitHub release. Its notes could not be saved: copy them from the summary of this run into rescue/${NOTES_FILE} first.`,
        commands: commands.slice(1),
    };
}

// `commit` is the hash of the release commit or null, `release` one of
// "published", "draft", "none" and "unknown", `dev` one of "behind",
// "diverged" and "ok" (which includes: there is none, or this is a beta).
export function explain(state) {
    const { repo, branch, tag, tagExists, commit, release, draftId, dev, npm, buildWorkflow, built } = state;

    if (!tagExists && !commit) {
        return {
            headline: `${tag} was not released: neither its commit nor its tag exists.`,
            steps: [{ text: "Fix the cause, then start the release again. Nothing has to be cleaned up.", commands: [] }],
        };
    }
    if (!tagExists) {
        return {
            headline: `${tag} stopped halfway: its commit is on '${branch}', but the tag does not exist.`,
            steps: [
                {
                    text: "Take the release commit back. That restores .release/next.md, the changelog and the version:",
                    commands: [`git switch ${branch}`, "git pull --ff-only", `git revert --no-edit ${commit}`, `git push origin ${branch}`],
                },
                { text: `Fix the cause, then start a new release on '${branch}'. It takes the same version.`, commands: [] },
            ],
        };
    }

    const steps = [];
    if (release === "draft") {
        steps.push({
            text: "Delete the unfinished draft of the release. The tag stays:",
            commands: [`gh api -X DELETE repos/${repo}/releases/${draftId}`],
        });
    }
    if (release === "unknown") {
        steps.push({
            text: "GitHub did not say whether the release exists. Look for it, and leave out the next step if it does:",
            commands: [`gh release view ${tag} -R ${repo}`],
        });
    }
    if (release !== "published") steps.push(createRelease(state));
    if (npm) {
        steps.push({
            text: "See whether the package was published:",
            commands: [`npm view ${npm.name}@${tag.slice(1)} version --registry=${npm.registry}`],
        });
        steps.push({
            text: "Only if it was not, publish it from the tag. This needs a token that may write packages:",
            commands: [
                "git fetch origin --tags",
                `git switch --detach ${tag}`,
                "npm ci",
                `npm publish --tag ${tag.includes("-") ? "beta" : "latest"}`,
            ],
        });
    }
    if (buildWorkflow && !built) {
        steps.push({
            text: `Build for the tag. If a newer version is out already, see afterwards that \`latest\` still means that one: ${IMAGE_TAGS}`,
            commands: [`gh workflow run ${quote(buildWorkflow)} -R ${repo} --ref ${tag}`],
        });
    }
    if (dev === "behind") {
        steps.push({
            text: `Bring ${BETA_BRANCH} up to the release:`,
            commands: ["git fetch origin --tags", `git push origin '${tag}^{commit}:refs/heads/${BETA_BRANCH}'`],
        });
    }
    if (dev === "diverged") {
        steps.push({
            text: `${BETA_BRANCH} has commits of its own. Merge ${STABLE_BRANCH} into it before the next beta:`,
            commands: [
                `git switch ${BETA_BRANCH}`,
                "git pull --ff-only",
                `git fetch origin ${STABLE_BRANCH}`,
                `git merge origin/${STABLE_BRANCH}`,
                `git push origin ${BETA_BRANCH}`,
            ],
        });
    }

    const page = {
        published: "the GitHub release exists as well",
        draft: "the GitHub release is an unfinished draft",
        none: "the GitHub release does not",
        unknown: "the GitHub release could not be checked",
    }[release];
    if (steps.length === 0) {
        return {
            headline: `${tag} is released: its commit, its tag and the GitHub release exist. Only a later step failed.`,
            steps: [{ text: "Nothing is missing. See the log for what failed.", commands: [] }],
        };
    }
    return {
        headline: `${tag} is half finished: its commit and tag exist, ${page}. Do not re-run this and do not release the version again.`,
        steps: [{ text: "Fix the cause. If it lies in the code of the tag, release a new version with the fix instead.", commands: [] }, ...steps],
    };
}

// When GitHub does not even answer what exists.
export function unanswered(tag) {
    return {
        headline: `${tag} may be half finished, and GitHub did not answer what exists.`,
        steps: [{ text: `Do not re-run this. Once GitHub answers, look for the commit, the tag and the release: ${README}`, commands: [] }],
    };
}

export function markdown({ headline, steps }) {
    const list = steps.map(({ text, commands }, index) =>
        [`${index + 1}. ${text}`, ...(commands.length > 0 ? ["", "   ```bash", ...commands.map((c) => `   ${c}`), "   ```"] : [])].join("\n"),
    );
    return `${[`# ${headline}`, ...list, `More on this: ${README}`].join("\n\n")}\n`;
}

// semantic-release ends without an error when it finds no version, and when
// the branch has moved on since the run started. Only the first is a reason to
// choose a step by hand.
export function nothingReleased({ branch, stale }) {
    if (stale) {
        return {
            headline: `'${branch}' has moved on since this run was started, so nothing was released.`,
            text: `A re-run always takes the old commit. If an earlier attempt of this run stopped halfway, follow the summary of that attempt (${README}). Otherwise start a new run.`,
        };
    }
    return {
        headline: "No commit since the last release calls for a version.",
        text: "With `bump: auto` only `feat`, `fix`, `perf` and `revert` do. Choose `patch`, `minor` or `major` to release regardless of the commit types.",
    };
}
