#!/usr/bin/env node
// Says how a run of .github/workflows/release.yml ended when it did not end in
// a release, started inside the project. Needs nothing installed.
//
//   rescue.mjs explain   after a failure: what exists and how to finish it
//   rescue.mjs nothing   semantic-release found nothing to release

import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { BETA_BRANCH, STABLE_BRANCH } from "./lib/checks.mjs";
import { explain, markdown, nothingReleased, unanswered } from "./lib/rescue.mjs";
import { list } from "./lib/version.mjs";

const { env } = process;
const repo = env.GITHUB_REPOSITORY;
const branch = env.GITHUB_REF_NAME;
const remote = `${env.GITHUB_SERVER_URL || "https://github.com"}/${repo}.git`;
const wait = Number(env.RESCUE_WAIT_MS ?? 5000);

// The token goes in through the environment: as part of the address it would
// be in the message of every error.
const gitEnv = {
    ...env,
    GIT_TERMINAL_PROMPT: "0",
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "http.extraHeader",
    GIT_CONFIG_VALUE_0: `Authorization: Basic ${Buffer.from(`x-access-token:${env.RELEASE_TOKEN}`).toString("base64")}`,
};
const git = (...args) =>
    execFileSync("git", args, { env: gitEnv, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

// A release often stops because GitHub does, so one refusal is not an answer.
async function ask(question) {
    for (let attempt = 1; ; attempt++) {
        try {
            return await question();
        } catch (error) {
            if (attempt === 3) throw error;
            await sleep(wait);
        }
    }
}

function contains(commit, ancestor) {
    try {
        git("merge-base", "--is-ancestor", ancestor, commit);
        return true;
    } catch (error) {
        if (error.status === 1) return false;
        throw error;
    }
}

// The remote's branches and the tag, by name.
function refs(...names) {
    const lines = git("ls-remote", remote, ...names).split("\n").filter(Boolean);
    return Object.fromEntries(lines.map((line) => line.split("\t").reverse()));
}

async function findRelease(tag) {
    const url = `${env.GITHUB_API_URL || "https://api.github.com"}/repos/${repo}/releases?per_page=100`;
    const response = await fetch(url, {
        headers: { authorization: `Bearer ${env.RELEASE_TOKEN}`, accept: "application/vnd.github+json" },
        signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
    const found = (await response.json()).filter((release) => release.tag_name === tag);
    return found.find((release) => !release.draft) ?? found[0];
}

async function lookUp(tag) {
    const head = `refs/heads/${branch}`;
    const dev = `refs/heads/${BETA_BRANCH}`;
    const found = await ask(() => {
        const answer = refs(head, dev, `refs/tags/${tag}`);
        git("fetch", "--quiet", "--no-tags", remote, ...Object.values(answer));
        return answer;
    });
    const tagHash = found[`refs/tags/${tag}`];
    const subject = `chore(release): ${tag.slice(1)} [skip ci]`;
    const commit = git("log", "--format=%H %s", `${env.GITHUB_SHA}..${found[head]}`)
        .split("\n")
        .find((line) => line.slice(41) === subject)
        ?.slice(0, 40);

    let devState = "ok";
    if (tagHash && branch === STABLE_BRANCH && found[dev] && !contains(found[dev], tagHash)) {
        devState = contains(tagHash, found[dev]) ? "behind" : "diverged";
    }

    let release = "unknown";
    let draftId;
    if (tagHash) {
        try {
            const page = await ask(() => findRelease(tag));
            release = !page ? "none" : page.draft ? "draft" : "published";
            draftId = page?.id;
        } catch (error) {
            console.log(`The GitHub release could not be looked up: ${error.message}`);
        }
    }
    return { tagExists: Boolean(tagHash), commit: commit ?? null, release, draftId, dev: devState };
}

function npmPackage() {
    if (env.RELEASE_NPM_PUBLISH !== "true") return null;
    const { name, publishConfig } = JSON.parse(readFileSync("package.json", "utf8"));
    return { name, registry: publishConfig?.registry ?? "https://registry.npmjs.org" };
}

async function explainRelease() {
    const tag = env.RELEASE_NEXT;
    let result;
    try {
        const state = await lookUp(tag);
        const version = { "{{version}}": tag.slice(1), "{{tag}}": tag };
        result = explain({
            ...state,
            repo,
            branch,
            tag,
            runId: env.GITHUB_RUN_ID,
            title: (env.RELEASE_NAME ?? "").replace(/\{\{(?:version|tag)\}\}/g, (field) => version[field]),
            assets: list(env.RELEASE_ASSETS),
            notesSaved: env.NOTES_SAVED === "true",
            npm: npmPackage(),
            buildWorkflow: env.BUILD_WORKFLOW,
            built: env.BUILT === "true",
        });
    } catch (error) {
        console.log(`What exists could not be looked up: ${error.message}`);
        result = unanswered(tag);
    }
    report(result.headline, markdown(result), "error");
}

async function nothing() {
    const dryRun = env.DRY_RUN === "true";
    let stale = false;
    try {
        const head = `refs/heads/${branch}`;
        const hash = await ask(() => refs(head)[head]);
        stale = Boolean(hash) && hash !== git("rev-parse", "HEAD");
    } catch (error) {
        console.log(`The branch could not be looked up: ${error.message}`);
    }
    const { headline, text } = nothingReleased({ branch, stale });
    report(headline, `# ${dryRun ? "Dry run: nothing to release" : "Nothing was released"}\n\n${headline}\n\n${text}\n`, dryRun ? "notice" : "error");
    // A dry run that finds nothing is not a failure.
    if (!dryRun) process.exitCode = 1;
}

function report(headline, text, level) {
    console.log(`::${level}::${headline}`);
    console.log(text);
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `\n${text}`);
}

const steps = { explain: explainRelease, nothing };
const step = steps[process.argv[2]];
if (!step) throw new Error("Usage: rescue.mjs explain|nothing");
await step();
