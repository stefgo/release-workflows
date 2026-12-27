import assert from "node:assert/strict";
import { test } from "node:test";
import { explain, markdown, nothingReleased, unanswered } from "../lib/rescue.mjs";

const base = {
    repo: "x/y",
    branch: "main",
    tag: "v1.0.1",
    runId: "42",
    title: "",
    assets: [],
    notesSaved: true,
    tagExists: true,
    commit: "abc",
    release: "none",
    dev: "ok",
    npm: null,
    buildWorkflow: "",
    built: false,
};
const text = (state) => markdown(explain({ ...base, ...state }));

test("nothing pushed: start again", () => {
    const result = text({ tagExists: false, commit: null });
    assert.match(result, /start the release again/);
    assert.doesNotMatch(result, /```/);
});

test("a commit without its tag is reverted", () => {
    const result = text({ tagExists: false, branch: "dev", tag: "v1.1.0-beta.1" });
    assert.match(result, /git revert --no-edit abc\n\s+git push origin dev/);
    assert.doesNotMatch(result, /gh release create/);
});

test("an application without its release: release first, then the image", () => {
    const result = text({ buildWorkflow: "build.yml", dev: "behind" });
    assert.match(result, /gh run download 42 -R x\/y -n release-notes -D rescue/);
    assert.match(result, /gh release create v1\.0\.1 -R x\/y --verify-tag --latest --title v1\.0\.1 --notes-file rescue\/notes\.md\n/);
    assert.ok(result.indexOf("gh release create") < result.indexOf("gh workflow run build.yml -R x/y --ref v1.0.1"));
    assert.match(result, /git push origin 'v1\.0\.1\^\{commit\}:refs\/heads\/dev'/);
    assert.doesNotMatch(result, /release-build|npm /);
});

test("Home Assistant: the built files are attached, a title is quoted", () => {
    const result = text({ assets: ["dist/card.js", "a.zip"], title: "Bob's Card 1.0.1" });
    assert.match(result, /-n release-build -D rescue/);
    assert.match(result, /--title 'Bob'\\''s Card 1\.0\.1' --notes-file rescue\/notes\.md rescue\/dist\/card\.js rescue\/a\.zip/);
});

test("a draft is deleted before the release is created", () => {
    const result = text({ release: "draft", draftId: 7 });
    assert.ok(result.indexOf("gh api -X DELETE repos/x/y/releases/7") < result.indexOf("gh release create"));
    assert.ok(result.includes("releases/7"));
});

test("a library: the package is looked for, and a beta stays off latest", () => {
    const npm = { name: "@x/y", registry: "https://npm.pkg.github.com" };
    const stable = text({ npm });
    assert.match(stable, /npm view @x\/y@1\.0\.1 version --registry=https:\/\/npm\.pkg\.github\.com/);
    assert.match(stable, /npm publish --tag latest/);
    const beta = text({ npm, branch: "dev", tag: "v1.1.0-beta.1" });
    assert.match(beta, /npm publish --tag beta/);
    assert.match(beta, /--prerelease --latest=false/);
});

test("with the release published only the rest is named", () => {
    const failedBuild = text({ release: "published", buildWorkflow: "build.yml" });
    assert.match(failedBuild, /gh workflow run/);
    assert.doesNotMatch(failedBuild, /gh release create/);
    assert.match(text({ release: "published", dev: "diverged" }), /git merge origin\/main/);
    const complete = text({ release: "published", buildWorkflow: "build.yml", built: true });
    assert.match(complete, /Nothing is missing/);
});

test("what could not be found out is said", () => {
    assert.match(text({ release: "unknown" }), /gh release view v1\.0\.1/);
    const unsaved = text({ notesSaved: false });
    assert.match(unsaved, /copy them from the summary/);
    assert.doesNotMatch(unsaved, /-n release-notes/);
    assert.match(markdown(unanswered("v1.0.1")), /did not answer/);
});

test("a branch that has moved on is not taken for one without commits", () => {
    const stale = nothingReleased({ branch: "main", stale: true });
    assert.doesNotMatch(`${stale.headline} ${stale.text}`, /patch/);
    assert.match(nothingReleased({ branch: "main", stale: false }).text, /Choose `patch`/);
});
