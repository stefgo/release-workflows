import assert from "node:assert/strict";
import { test } from "node:test";
import config from "../release.config.mjs";

// The projects grant the release job neither issues nor pull-requests: write.
// A comment, a label or an issue would need them, and that would first show in
// a release.
test("the GitHub plugin writes no comments and no issues", () => {
    const [, options] = config.plugins.find(([name]) => name === "@semantic-release/github");
    assert.equal(options.successCommentCondition, false);
    assert.equal(options.failCommentCondition, false);
});
