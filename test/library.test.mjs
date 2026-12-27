import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createProject, makeLibrary, startServer, TOKEN } from "../testing/project.mjs";

describe("a library is published", { concurrency: true }, () => {
    test("from main as latest", async (t) => {
        const server = await startServer(t);
        const project = createProject(t);
        const result = await project.release(server, makeLibrary(project, server));
        assert.equal(result.code, 0, result.log);
        assert.equal(result.outputs.tag, "v1.1.0");
        assert.deepEqual(server.packages, [{ versions: ["1.1.0"], tags: { latest: "1.1.0" }, authorization: `Bearer ${TOKEN}` }]);
        assert.equal(JSON.parse(project.remote("show", "v1.1.0:package.json")).version, "1.1.0");
    });

    test("from dev as beta, not under the name of the branch", async (t) => {
        const server = await startServer(t);
        const project = createProject(t);
        project.git("switch", "--quiet", "--create", "dev");
        const result = await project.release(server, makeLibrary(project, server));
        assert.equal(result.code, 0, result.log);
        assert.deepEqual(server.packages[0]?.tags, { beta: "1.1.0-beta.1" });
    });
});
