import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { build, copyOutputs, outputs } from "../lib/build.mjs";

function directory(t) {
    const path = mkdtempSync(join(tmpdir(), "build-"));
    t.after(() => rmSync(path, { recursive: true, force: true }));
    return path;
}

test("the build sees the version and hands over the named files only", (t) => {
    const cwd = directory(t);
    const to = directory(t);
    writeFileSync(join(cwd, "package.json"), '{ "version": "1.0.0" }');
    writeFileSync(join(cwd, "manifest.json"), '{ "version": "1.0.0" }');
    build({
        cwd,
        to,
        tag: "v1.1.0",
        versionFiles: ["manifest.json"],
        buildCommand: 'mkdir dist\ncat package.json manifest.json > dist/card.js\necho "$RELEASE_VERSION $RELEASE_TAG" >> dist/card.js\ntouch other',
        assets: ["dist/card.js"],
        npmPublish: false,
    });
    assert.equal(readFileSync(join(to, "dist/card.js"), "utf8"), '{ "version": "1.1.0" }{ "version": "1.1.0" }1.1.0 v1.1.0\n');
    assert.ok(!existsSync(join(to, "other")));
});

test("a file nobody named is not taken over", (t) => {
    const from = directory(t);
    const to = directory(t);
    writeFileSync(join(from, "card.zip"), "zip");
    writeFileSync(join(from, "package.json"), "planted");
    writeFileSync(join(to, "package.json"), "own");
    copyOutputs(["card.zip"], from, to);
    assert.equal(readFileSync(join(to, "card.zip"), "utf8"), "zip");
    assert.equal(readFileSync(join(to, "package.json"), "utf8"), "own");
});

test("a link and a missing file are refused", (t) => {
    const from = directory(t);
    mkdirSync(join(from, "dist"));
    symlinkSync("/etc/hosts", join(from, "dist/index.js"));
    assert.throws(() => copyOutputs(["dist"], from, directory(t)), /neither a file nor a directory/);
    assert.throws(() => copyOutputs(["card.zip"], from, directory(t)), /did not produce 'card\.zip'/);
});

test("a library hands over dist, and only plain paths inside the project are taken", () => {
    assert.deepEqual(outputs({ assets: [], npmPublish: true }), ["dist"]);
    for (const path of ["../x", "/etc/hosts", "dist/../../x", "dist/*.js"]) {
        assert.throws(() => outputs({ assets: [path], npmPublish: false }), /not a path inside the project/);
    }
});
