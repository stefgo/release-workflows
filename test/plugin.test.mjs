import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { generateNotes, prepare, verifyConditions, verifyRelease } from "../plugin.mjs";

// semantic-release generates the notes a second time once a prepare step has
// made a commit -- and by then .release/next.md is empty. What it generates
// last is what the release page shows.
test("the notes generated after the release commit still hold the hand-written part", async (t) => {
    const cwd = mkdtempSync(join(tmpdir(), "release-"));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    execFileSync("git", ["init", "--quiet"], { cwd });
    mkdirSync(join(cwd, ".release"));
    writeFileSync(join(cwd, ".release/next.md"), "<!-- hint -->\n\n### Rebuilt\n\nOn a new base.\n");

    const summary = join(cwd, "summary.md");
    const output = join(cwd, "output");
    const notes = join(cwd, "kept/notes.md");
    writeFileSync(join(cwd, ".release/footer.md"), "Image {{version}}\n");
    const context = {
        cwd,
        env: { GITHUB_STEP_SUMMARY: summary, GITHUB_OUTPUT: output, RELEASE_NOTES_FILE: notes },
        branch: { name: "main" },
        commits: [],
        lastRelease: { gitTag: "v1.0.0", version: "1.0.0" },
        nextRelease: { gitTag: "v1.0.1", version: "1.0.1", type: "patch" },
        options: { repositoryUrl: "https://github.com/x/y", dryRun: false },
        logger: { log() {}, warn() {} },
    };
    const config = { bump: "patch", versionFiles: [], notes: { preset: "conventionalcommits" } };

    await verifyConditions(config, context);
    const first = await generateNotes(config, context);
    await prepare(config, context);
    assert.doesNotMatch(readFileSync(join(cwd, ".release/next.md"), "utf8"), /Rebuilt/);
    const second = await generateNotes(config, context);

    assert.match(first, /### Rebuilt\n\nOn a new base\./);
    assert.equal(second, first);
    assert.equal(readFileSync(summary, "utf8").match(/^# v1\.0\.1$/gm).length, 1);
    assert.equal(readFileSync(output, "utf8"), "next=v1.0.1\n");
    assert.equal(readFileSync(notes, "utf8"), `${first.trim()}\n\nImage 1.0.1\n`);
});

test("a release of another version than the built one is refused", async () => {
    const context = { cwd: tmpdir(), branch: { name: "dev", prerelease: true }, nextRelease: { gitTag: "v1.0.2" } };
    await assert.rejects(verifyRelease({ builtTag: "v1.0.1" }, context), { code: "EBUILTVERSION" });
    await verifyRelease({ builtTag: "v1.0.2" }, context);
    await verifyRelease({ builtTag: "" }, context);
});
