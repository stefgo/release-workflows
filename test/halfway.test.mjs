import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { createProject, makeLibrary, startServer } from "../testing/project.mjs";

// Releases that stop halfway, and what rescue.mjs says about each: the hints
// themselves are tested in rescue.test.mjs, here that they fit what exists.

function explain(project, server, next, variables = {}) {
    return project.script("rescue.mjs", ["explain"], server, { RELEASE_NEXT: next, NOTES_SAVED: "true", ...variables });
}

// Makes the remote turn down pushes to refs that match the pattern.
function refusePush(project, pattern) {
    const hook = join(project.remote("rev-parse", "--absolute-git-dir"), "hooks/pre-receive");
    writeFileSync(hook, `#!/bin/sh\nwhile read -r _ _ ref; do case "$ref" in ${pattern}) exit 1;; esac; done\n`);
    chmodSync(hook, 0o755);
}

describe("a release that stops", { concurrency: true }, () => {
    test("at the GitHub release leaves commit and tag", async (t) => {
        const server = await startServer(t, "release");
        const project = createProject(t);
        project.git("push", "--quiet", "origin", "HEAD:refs/heads/dev");
        project.commit("fix: Repair it");
        const start = project.git("rev-parse", "HEAD");
        const result = await project.release(server);
        assert.notEqual(result.code, 0);
        // `next` without `tag` is what the steps of release.yml rely on.
        assert.deepEqual(result.outputs, { next: "v1.0.1" });
        assert.equal(project.remote("tag", "--list", "v1.0.1"), "v1.0.1");

        const hint = await explain(project, server, "v1.0.1", { GITHUB_SHA: start, BUILD_WORKFLOW: "build.yml" });
        assert.match(hint.summary, /gh release create v1\.0\.1/);
        assert.match(hint.summary, /gh workflow run build\.yml/);
        assert.match(hint.summary, /Bring dev up to the release/);
        assert.doesNotMatch(hint.summary, /npm publish|-X DELETE/);

        // A re-run takes the old commit: no version, but no reason to force one.
        project.git("reset", "--quiet", "--hard", start);
        const rerun = await project.script("rescue.mjs", ["nothing"], server);
        assert.equal(rerun.code, 1);
        assert.match(rerun.summary, /has moved on/);
        assert.doesNotMatch(rerun.summary, /patch/);
    });

    test("at a file leaves a draft", async (t) => {
        const server = await startServer(t, "asset");
        const project = createProject(t);
        project.commit("fix: Repair it");
        const start = project.git("rev-parse", "HEAD");
        project.write({ "card.zip": "zip" });
        const result = await project.release(server, { RELEASE_ASSETS: "card.zip" });
        assert.notEqual(result.code, 0);
        const hint = await explain(project, server, "v1.0.1", { GITHUB_SHA: start, RELEASE_ASSETS: "card.zip" });
        assert.match(hint.summary, /-X DELETE repos\/x\/y\/releases\/1\n/);
        assert.match(hint.summary, /rescue\/card\.zip/);
    });

    test("at the package leaves neither package nor release", async (t) => {
        const server = await startServer(t, "package");
        const project = createProject(t);
        const variables = makeLibrary(project, server);
        const start = project.git("rev-parse", "HEAD");
        const result = await project.release(server, variables);
        assert.notEqual(result.code, 0);
        assert.deepEqual(result.outputs, { next: "v1.1.0" });
        assert.deepEqual(server.releases, []);
        const hint = await explain(project, server, "v1.1.0", { GITHUB_SHA: start, RELEASE_NPM_PUBLISH: "true" });
        assert.match(hint.summary, /gh release create v1\.1\.0/);
        assert.match(hint.summary, /npm publish --tag latest/);
    });

    test("at the tag leaves the commit, and a revert makes way for the same version", async (t) => {
        const server = await startServer(t);
        const project = createProject(t);
        project.commit("fix: Repair it");
        const start = project.git("rev-parse", "HEAD");
        project.git("push", "--quiet", "origin", "main");
        refusePush(project, "refs/tags/*");
        const result = await project.release(server);
        assert.notEqual(result.code, 0);
        const released = project.remote("rev-parse", "main");
        const hint = await explain(project, server, "v1.0.1", { GITHUB_SHA: start });
        assert.match(hint.summary, new RegExp(`git revert --no-edit ${released}`));
        assert.doesNotMatch(hint.summary, /gh release create/);

        refusePush(project, "none");
        project.git("tag", "--delete", "v1.0.1");
        project.git("revert", "--no-edit", released);
        const again = await project.release(server);
        assert.equal(again.outputs.tag, "v1.0.1", again.log);
        assert.equal(project.remote("show", "main:CHANGELOG.md").match(/^## \[1\.0\.1\]/gm).length, 1);
    });

    test("at the commit leaves nothing", async (t) => {
        const server = await startServer(t);
        const project = createProject(t);
        project.commit("fix: Repair it");
        const start = project.git("rev-parse", "HEAD");
        project.git("push", "--quiet", "origin", "main");
        refusePush(project, "refs/heads/main");
        const result = await project.release(server);
        assert.notEqual(result.code, 0);
        const hint = await explain(project, server, "v1.0.1", { GITHUB_SHA: start });
        assert.match(hint.summary, /neither its commit nor its tag exists/);
    });
});
