import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { load } from "js-yaml";
import { createProject, REPO, startServer, TOKEN } from "../testing/project.mjs";

// The shell steps of release.yml, taken from the file itself.
const { jobs } = load(readFileSync(new URL("../.github/workflows/release.yml", import.meta.url), "utf8"));

function runStep(name, options) {
    const step = jobs.release.steps.find((candidate) => candidate.name === name);
    assert.ok(step?.run, `release.yml has no step '${name}' with a script`);
    assert.doesNotMatch(step.run, /\$\{\{/, "an expression in a script cannot be tested, and may inject code");
    // As GitHub runs a step without a shell of its own.
    return spawnSync("bash", ["-e", "-c", step.run], { encoding: "utf8", ...options });
}

function bringDevUp(project) {
    return runStep("Bring dev up to the release", {
        cwd: project.cwd,
        env: { ...project.env, RELEASE_TOKEN: TOKEN, GITHUB_REPOSITORY: REPO },
    });
}

test("dev is moved to the release when it has nothing of its own", (t) => {
    const project = createProject(t);
    project.git("push", "--quiet", "origin", "HEAD:refs/heads/dev");
    project.commit("chore(release): 1.0.1");
    assert.equal(bringDevUp(project).status, 0);
    assert.equal(project.remote("rev-parse", "dev"), project.git("rev-parse", "HEAD"));
});

test("a dev with commits of its own is left alone, with a warning", (t) => {
    const project = createProject(t);
    project.git("switch", "--quiet", "--create", "dev");
    project.commit("feat: Add it");
    project.git("push", "--quiet", "origin", "dev");
    const before = project.git("rev-parse", "HEAD");
    project.git("switch", "--quiet", "main");
    project.commit("chore(release): 1.0.1");
    const result = bringDevUp(project);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /::warning::dev has commits/);
    assert.equal(project.remote("rev-parse", "dev"), before);
});

test("a project without dev gets none", (t) => {
    const project = createProject(t);
    const result = bringDevUp(project);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /There is no dev branch/);
    assert.equal(project.remote("branch", "--list", "dev"), "");
});

// Runs the step with a gh that notes its calls and answers as told.
function buildForTag(t, answers) {
    const bin = mkdtempSync(join(tmpdir(), "gh-"));
    t.after(() => rmSync(bin, { recursive: true, force: true }));
    const calls = join(bin, "calls");
    writeFileSync(join(bin, "gh"), `#!/bin/bash\necho "$*" >> "${calls}"\ncase "$1 $2" in\n${answers}\nesac\n`);
    // The step waits between its questions; the test need not.
    writeFileSync(join(bin, "sleep"), "#!/bin/bash\n");
    for (const file of ["gh", "sleep"]) chmodSync(join(bin, file), 0o755);
    const result = runStep("Build for the new tag", {
        env: { PATH: `${bin}:${process.env.PATH}`, TAG: "v1.0.1", BUILD_WORKFLOW: "build.yml", GITHUB_REPOSITORY: REPO, GITHUB_SERVER_URL: "https://github.com" },
    });
    return { ...result, calls: readFileSync(calls, "utf8").trim().split("\n") };
}

test("the build is started on the tag and waited for", (t) => {
    const result = buildForTag(t, '"run list") echo 7;;');
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.calls[0], "workflow run build.yml --ref v1.0.1");
    assert.equal(result.calls.at(-1), "run watch 7 --exit-status");
});

test("a build that fails, and one that never appears, fail the release", (t) => {
    assert.notEqual(buildForTag(t, '"run list") echo 7;;\n"run watch") exit 1;;').status, 0);
    const missing = buildForTag(t, '"run list") ;;');
    assert.notEqual(missing.status, 0);
    assert.match(missing.stdout, /::error::build\.yml was dispatched but no run appeared for v1\.0\.1/);
});

test("the preflight lets a release pass, and names what stands in its way", async (t) => {
    const server = await startServer(t);
    const project = createProject(t);
    assert.equal((await project.script("preflight.mjs", [], server)).code, 0);

    project.commit("docs: Take the notes out", { ".release/next.md": "" });
    const noNotes = await project.script("preflight.mjs", [], server);
    assert.equal(noNotes.code, 1);
    assert.match(noNotes.log, /::error::\.release\/next\.md holds no text/);

    project.git("switch", "--quiet", "--create", "topic");
    const wrongBranch = await project.script("preflight.mjs", [], server);
    assert.equal(wrongBranch.code, 1);
    assert.match(wrongBranch.log, /not on 'topic'/);
});

test("the preflight refuses a beta while dev lacks the last stable version", async (t) => {
    const server = await startServer(t);
    const project = createProject(t);
    project.git("branch", "dev");
    project.commit("chore(release): 1.0.1");
    project.git("tag", "v1.0.1");
    project.git("switch", "--quiet", "dev");
    const result = await project.script("preflight.mjs", [], server);
    assert.equal(result.code, 1);
    assert.match(result.log, /v1\.0\.1 was released from 'main'/);
});

const allSteps = Object.values(jobs).flatMap(({ steps }) => steps);
const uses = (action) => allSteps.filter((step) => step.uses?.startsWith(`${action}@`));

// The build runs code from elsewhere; next to a token that may write it could
// take the token.
test("what the project builds runs in the one job that may only read", () => {
    assert.deepEqual(jobs.build.permissions, { contents: "read" });
    assert.doesNotMatch(JSON.stringify(jobs.build), /secrets\.|github\.token|RELEASE_TOKEN/);
    const builds = Object.keys(jobs).filter((name) => JSON.stringify(jobs[name].steps).includes("inputs.build_command"));
    assert.deepEqual(builds, ["build"]);
    // The release job takes no script of the project along when it publishes.
    const release = jobs.release.steps.find(({ id }) => id === "release");
    assert.equal(release.env.NPM_CONFIG_IGNORE_SCRIPTS, "${{ inputs.npm_publish }}");
});

test("no job leaves a token or a cache behind for another", () => {
    assert.equal(uses("actions/checkout").length, 6);
    for (const step of uses("actions/checkout")) assert.equal(step.with["persist-credentials"], false);
    assert.equal(uses("actions/setup-node").length, 3);
    for (const step of uses("actions/setup-node")) assert.equal(step.with["package-manager-cache"], false);
});

// `tag` is only written once everything is published: asked for that, the steps
// would stay silent in the very case they are for.
test("a release that stops halfway is explained, whatever it had published", () => {
    const halfway = "${{ (failure() || cancelled()) && !inputs.dry_run && steps.release.outputs.next != '' }}";
    for (const name of ["Keep the notes of a half-finished release", "Explain a half-finished release"]) {
        assert.equal(jobs.release.steps.find((step) => step.name === name)?.if, halfway, name);
    }
});
