import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { newest } from "../lib/newest.mjs";

const TAGS = ["v1", "v1.2.0", "v1.3.0", "v1.3.1", "v1.3.2", "v1.4.0-beta.1"];
const SCRIPT = fileURLToPath(new URL("../newest-tag/newest.mjs", import.meta.url));

test("only the newest version moves latest, only the newest of its line the short tag", () => {
    assert.deepEqual(newest("v1.3.2", TAGS), { latest: true, minor: true });
    assert.deepEqual(newest("v1.3.1", TAGS), { latest: false, minor: false });
    assert.deepEqual(newest("v1.2.0", TAGS), { latest: false, minor: true });
});

test("a beta and a moving tag move nothing", () => {
    assert.deepEqual(newest("v1.4.0-beta.1", TAGS), { latest: false, minor: false });
    assert.deepEqual(newest("v1", TAGS), { latest: false, minor: false });
});

test("versions are compared as numbers", () => {
    const tags = ["v1.9.0", "v1.10.0", "v1.1.9", "v1.1.10"];
    assert.deepEqual(newest("v1.10.0", tags), { latest: true, minor: true });
    assert.deepEqual(newest("v1.9.0", tags), { latest: false, minor: true });
    assert.deepEqual(newest("v1.1.9", tags), { latest: false, minor: false });
    // 1.10.0 is not of the line 1.1
    assert.deepEqual(newest("v1.1.10", tags), { latest: false, minor: true });
});

test("a list without the tag is refused", () => {
    assert.throws(() => newest("v1.3.3", TAGS), /not among the tags/);
});

test("the script reads the tags of the remote, and fails without them", (t) => {
    const root = mkdtempSync(join(tmpdir(), "newest-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const git = (...args) => execFileSync("git", ["-C", join(root, "x/y.git"), ...args], { encoding: "utf8" }).trim();
    execFileSync("git", ["init", "--quiet", "--bare", join(root, "x/y.git")]);
    const identity = ["-c", "user.name=t", "-c", "user.email=t@example.invalid"];
    const tree = execFileSync("git", ["-C", join(root, "x/y.git"), "hash-object", "-t", "tree", "-w", "--stdin"], { input: "", encoding: "utf8" }).trim();
    const commit = git(...identity, "commit-tree", tree, "-m", "x");
    git("tag", "v1.0.0", commit);
    // Annotated, which ls-remote lists twice.
    git(...identity, "tag", "-a", "-m", "x", "v1.0.1", commit);

    const run = (ref, repo = "x/y") => {
        const output = join(root, `out-${ref.split("/").pop()}`);
        const env = { ...process.env, GITHUB_SERVER_URL: `file://${root}`, GITHUB_REPOSITORY: repo, GITHUB_REF: ref, GITHUB_OUTPUT: output, TOKEN: "secret", ASK_WAIT_MS: "1" };
        const result = spawnSync(process.execPath, [SCRIPT], { env, encoding: "utf8" });
        return { ...result, output: () => readFileSync(output, "utf8") };
    };
    assert.equal(run("refs/tags/v1.0.1").output(), "latest=true\nminor=true\n");
    assert.equal(run("refs/tags/v1.0.0").output(), "latest=false\nminor=false\n");
    assert.equal(run("refs/heads/main").output(), "latest=false\nminor=false\n");
    const missing = run("refs/tags/v9.0.0", "x/none");
    assert.equal(missing.status, 1);
    assert.match(missing.stdout, /::error::/);
    assert.doesNotMatch(missing.stdout + missing.stderr, /secret/);
});
