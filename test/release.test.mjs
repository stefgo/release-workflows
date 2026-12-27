import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createProject, startServer } from "../testing/project.mjs";

// Whole releases with the real semantic-release; see testing/project.mjs.

async function setUp(t, refuse) {
    return { server: await startServer(t, refuse), project: createProject(t) };
}

describe("a release", { concurrency: true }, () => {
    test("from main commits, tags and publishes", async (t) => {
        const { server, project } = await setUp(t);
        project.commit("fix: Repair it", { ".release/footer.md": "Image {{version}}\n" });
        const result = await project.release(server);
        assert.equal(result.code, 0, result.log);
        assert.deepEqual(result.outputs, { next: "v1.0.1", tag: "v1.0.1", version: "1.0.1" });

        assert.equal(project.remote("log", "-1", "--format=%s", "main"), "chore(release): 1.0.1 [skip ci]");
        assert.equal(project.remote("rev-parse", "v1.0.1"), project.remote("rev-parse", "main"));
        assert.equal(project.remote("show", "main:manifest.json"), '{ "version": "1.0.1" }');
        assert.doesNotMatch(project.remote("show", "main:.release/next.md"), /Written by hand/);
        assert.match(project.remote("show", "main:CHANGELOG.md"), /^# Changelog\n\n## \[1\.0\.1\][^\n]*\n\nWritten by hand\./);

        assert.equal(server.releases.length, 1);
        const [release] = server.releases;
        assert.equal(release.tag_name, "v1.0.1");
        assert.equal(release.prerelease, false);
        assert.match(release.body, /Written by hand\.[\s\S]*Repair it[\s\S]*Image 1\.0\.1/);
        // Nothing the release job has no permission for.
        assert.deepEqual(server.other, []);
    });

    test("from dev is a beta and keeps the notes", async (t) => {
        const { server, project } = await setUp(t);
        project.git("switch", "--quiet", "--create", "dev");
        project.commit("feat: Add it");
        const result = await project.release(server);
        assert.equal(result.outputs.tag, "v1.1.0-beta.1", result.log);
        assert.equal(server.releases[0].prerelease, true);
        assert.match(project.remote("show", "dev:.release/next.md"), /Written by hand/);

        project.commit("fix: Repair it");
        const second = await project.release(server);
        assert.equal(second.outputs.tag, "v1.1.0-beta.2", second.log);
    });

    test("attaches the files and carries the name", async (t) => {
        const { server, project } = await setUp(t);
        project.commit("fix: Repair it");
        project.write({ "card.zip": "zip" });
        const result = await project.release(server, { RELEASE_ASSETS: "card.zip", RELEASE_NAME: "Card {{version}}" });
        assert.equal(result.code, 0, result.log);
        assert.deepEqual(server.releases[0].assets, ["card.zip"]);
        assert.equal(server.releases[0].name, "Card 1.0.1");
        assert.equal(server.releases[0].draft, false);
    });

    for (const [name, message, variables, tag] of [
        ["a step below what the commits call for", "feat: Add it", { RELEASE_BUMP: "patch" }, "v1.0.1"],
        ["a step without a commit that calls for one", "docs: Explain it", { RELEASE_BUMP: "major" }, "v2.0.0"],
        ["a breaking change of an application", "feat: Add it\n\nBREAKING CHANGE: Different", {}, "v1.1.0"],
        ["a breaking change of a library", "feat: Add it\n\nBREAKING CHANGE: Different", { RELEASE_BREAKING: "major" }, "v2.0.0"],
    ]) {
        test(`takes ${name}`, async (t) => {
            const { server, project } = await setUp(t);
            project.commit(message);
            const result = await project.release(server, variables);
            assert.equal(result.outputs.tag, tag, result.log);
        });
    }
});

describe("no release", { concurrency: true }, () => {
    function untouched(project, server, tags = "v1.0.0") {
        assert.equal(project.remote("rev-parse", "main"), project.git("rev-parse", "main"));
        assert.equal(project.git("log", "-1", "--format=%an", "main"), "test");
        assert.equal(project.remote("tag", "--list"), tags);
        assert.deepEqual(server.releases, []);
    }

    test("while a beta of it is not merged", async (t) => {
        const { server, project } = await setUp(t);
        project.git("switch", "--quiet", "--create", "dev");
        project.commit("feat: Add it");
        project.git("tag", "v1.1.0-beta.1");
        project.git("switch", "--quiet", "main");
        project.commit("feat: Add something else");
        const result = await project.release(server);
        assert.notEqual(result.code, 0);
        assert.match(result.log, /EBETASNOTMERGED/);
        assert.match(result.log, /::error::v1\.1\.0-beta\.1 was released from 'dev'/);
        untouched(project, server, "v1.0.0\nv1.1.0-beta.1");
    });

    test("but a warning for a fix ahead of a beta", async (t) => {
        const { server, project } = await setUp(t);
        project.git("switch", "--quiet", "--create", "dev");
        project.commit("feat: Add it");
        project.git("tag", "v1.1.0-beta.1");
        project.git("switch", "--quiet", "main");
        project.commit("fix: Repair it");
        const result = await project.release(server);
        assert.equal(result.outputs.tag, "v1.0.1", result.log);
        assert.match(result.log, /::warning::v1\.1\.0-beta\.1 is not part of 'main'/);
    });

    test("of a beta while dev lacks the last stable version", async (t) => {
        const { server, project } = await setUp(t);
        project.git("branch", "dev");
        project.commit("chore(release): 1.0.1");
        project.git("tag", "v1.0.1");
        project.git("switch", "--quiet", "dev");
        project.commit("feat: Add it");
        const result = await project.release(server);
        assert.notEqual(result.code, 0);
        assert.match(result.log, /ENOTMERGEDBACK/);
        assert.deepEqual(server.releases, []);
    });

    test("without notes", async (t) => {
        const { server, project } = await setUp(t);
        project.commit("fix: Repair it", { ".release/next.md": "<!-- nothing yet -->\n" });
        const result = await project.release(server);
        assert.notEqual(result.code, 0);
        assert.match(result.log, /ENOTES/);
        untouched(project, server);
    });

    test("without a commit that calls for one", async (t) => {
        const { server, project } = await setUp(t);
        project.commit("docs: Explain it");
        const result = await project.release(server);
        assert.equal(result.code, 0, result.log);
        // The empty output is what "Nothing to release" in release.yml asks for.
        assert.deepEqual(result.outputs, {});
        untouched(project, server);

        const rescue = await project.script("rescue.mjs", ["nothing"], server);
        assert.equal(rescue.code, 1);
        assert.match(rescue.summary, /Choose `patch`/);
        const dryRun = await project.script("rescue.mjs", ["nothing"], server, { DRY_RUN: "true" });
        assert.equal(dryRun.code, 0);
    });

    test("in a dry run, which shows version and notes", async (t) => {
        const { server, project } = await setUp(t);
        project.commit("fix: Repair it");
        const result = await project.release(server, {}, ["--dry-run"]);
        assert.equal(result.code, 0, result.log);
        assert.deepEqual(result.outputs, { next: "v1.0.1" });
        assert.match(result.summary, /# Dry run: v1\.0\.1[\s\S]*Written by hand/);
        untouched(project, server);
    });
});
