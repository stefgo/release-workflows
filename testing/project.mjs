// What the tests of a whole release run against: a throwaway project whose
// GitHub repository is a bare one next to it, and a server that answers for
// the GitHub API and for the npm registry. semantic-release itself is real.
// Not in test/, where node --test would take it for a test.

import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
export const REPO = "x/y";
export const TOKEN = "dummy-token";

// `refuse` names what the server turns down: "release", "asset" or "package".
// What it was asked to write is in `releases`, `packages` and `other`; the
// last one stays empty in a release that writes nothing else.
export async function startServer(t, refuse) {
    const releases = [];
    const packages = [];
    const other = [];
    const server = http.createServer((request, response) => {
        const chunks = [];
        request.on("data", (chunk) => chunks.push(chunk));
        request.on("end", () => {
            const { method, url } = request;
            const answer = (status, body) => {
                response.writeHead(status, { "content-type": "application/json" });
                response.end(JSON.stringify(body));
            };
            const body = () => JSON.parse(Buffer.concat(chunks).toString());
            const refused = () => answer(422, { message: "refused" });

            if (method === "GET" && url === `/repos/${REPO}`) {
                return answer(200, { full_name: REPO, clone_url: `https://github.com/${REPO}.git`, permissions: { push: true } });
            }
            if (method === "GET" && url.startsWith(`/repos/${REPO}/releases?`)) return answer(200, releases);
            if (method === "POST" && url === `/repos/${REPO}/releases`) {
                if (refuse === "release") return refused();
                releases.push({ ...body(), id: releases.length + 1, assets: [] });
                const { id } = releases.at(-1);
                return answer(201, { id, html_url: `${address()}/release`, upload_url: `${address()}/upload/${id}{?name,label}` });
            }
            if (method === "POST" && url.startsWith("/upload/")) {
                if (refuse === "asset") return refused();
                const { pathname, searchParams } = new URL(url, address());
                releases[Number(pathname.split("/").pop()) - 1].assets.push(searchParams.get("name"));
                return answer(201, { browser_download_url: `${address()}/asset` });
            }
            if (method === "PATCH" && url.startsWith(`/repos/${REPO}/releases/`)) {
                Object.assign(releases[Number(url.split("/").pop()) - 1], body());
                return answer(200, { html_url: `${address()}/release` });
            }
            // npm asks for the package before it publishes; it is not there yet.
            if (method === "GET" && url === "/@x%2fy") return answer(404, { error: "not found" });
            if (method === "PUT" && url === "/@x%2fy") {
                if (refuse === "package") return answer(403, { error: "refused" });
                const { versions, "dist-tags": tags } = body();
                packages.push({ versions: Object.keys(versions), tags, authorization: request.headers.authorization });
                return answer(201, { ok: true });
            }
            other.push(`${method} ${url}`);
            return answer(404, { message: "not expected by the test" });
        });
    });
    const address = () => `http://127.0.0.1:${server.address().port}`;
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    t.after(() => server.close());
    return { address: address(), releases, packages, other };
}

// A project with v1.0.0 released from main.
export function createProject(t) {
    const directory = mkdtempSync(join(tmpdir(), "release-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const cwd = join(directory, "project");
    const bare = join(directory, "remote.git");
    const config = join(directory, "gitconfig");
    // Nothing of the machine's own git or npm setup gets in.
    const env = { PATH: process.env.PATH, HOME: directory, GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: "1" };
    const addresses = ["", `x-access-token:${TOKEN}@`, `${TOKEN}@`].map((login) => `https://${login}github.com/${REPO}.git`);
    writeFileSync(
        config,
        [
            "[user]\nname = test\nemail = test@example.invalid",
            "[init]\ndefaultBranch = main",
            `[url "file://${bare}"]`,
            ...addresses.map((address) => `insteadOf = ${address}`),
            "",
        ].join("\n"),
    );
    const run = (args, at) => execFileSync("git", args, { cwd: at, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    const git = (...args) => run(args, cwd);
    const remote = (...args) => run(args, bare);
    const write = (files) => {
        for (const [file, text] of Object.entries(files)) {
            mkdirSync(dirname(join(cwd, file)), { recursive: true });
            writeFileSync(join(cwd, file), text);
        }
    };
    const commit = (message, files = {}) => {
        write(files);
        git("add", "--all");
        git("commit", "--quiet", "--allow-empty", "-m", message);
    };

    mkdirSync(cwd);
    run(["init", "--quiet", "--bare", bare], directory);
    git("init", "--quiet");
    git("remote", "add", "origin", addresses[0]);
    commit("feat: Start", {
        ".release/next.md": "Written by hand.\n",
        "CHANGELOG.md": "# Changelog\n",
        "manifest.json": '{ "version": "1.0.0" }\n',
    });
    git("tag", "v1.0.0");
    git("push", "--quiet", "--tags", "origin", "main");

    // What GitHub sets for a run on the current branch.
    const runEnv = (server) => {
        const branch = git("branch", "--show-current");
        return {
            ...env,
            CI: "true",
            GITHUB_ACTION: "test",
            GITHUB_ACTIONS: "true",
            GITHUB_API_URL: server.address,
            GITHUB_EVENT_NAME: "workflow_dispatch",
            GITHUB_REF: `refs/heads/${branch}`,
            GITHUB_REF_NAME: branch,
            GITHUB_REPOSITORY: REPO,
            GITHUB_RUN_ID: "42",
            GITHUB_SHA: git("rev-parse", "HEAD"),
        };
    };
    const node = (script, args, variables) =>
        new Promise((done) => {
            const output = join(directory, "output");
            const summary = join(directory, "summary");
            for (const file of [output, summary]) writeFileSync(file, "");
            const options = { cwd, env: { ...variables, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary } };
            execFile(process.execPath, [join(ROOT, script), ...args], options, (error, stdout, stderr) =>
                done({
                    code: error ? error.code : 0,
                    log: stdout + stderr,
                    summary: readFileSync(summary, "utf8"),
                    outputs: Object.fromEntries(readFileSync(output, "utf8").split("\n").filter(Boolean).map((line) => line.split("="))),
                }),
            );
        });

    return {
        cwd,
        env,
        git,
        remote,
        write,
        commit,
        runEnv,
        // Pushes the branch and releases from it the way release.yml does.
        release: (server, variables = {}, options = []) => {
            git("push", "--quiet", "--tags", "origin", "HEAD");
            return node("node_modules/semantic-release/bin/semantic-release.js", ["--extends", join(ROOT, "release.config.mjs"), ...options], {
                ...runEnv(server),
                GITHUB_TOKEN: TOKEN,
                RELEASE_VERSION_FILES: "manifest.json",
                ...variables,
            });
        },
        script: (name, args, server, variables = {}) =>
            node(name, args, { ...runEnv(server), RELEASE_TOKEN: TOKEN, ASK_WAIT_MS: "1", ...variables }),
    };
}

// Makes the project a library with a built dist, and gives the variables
// release.yml sets for npm_publish.
export function makeLibrary(project, server) {
    project.commit("feat: Become a library", {
        ".gitignore": "dist\n",
        "package.json": JSON.stringify({
            name: "@x/y",
            version: "1.0.0",
            files: ["dist"],
            // The build job has run it; the release must not.
            scripts: { prepublishOnly: "exit 9" },
            publishConfig: { registry: server.address },
        }),
    });
    project.write({ "dist/index.js": "export default 1;\n" });
    return { RELEASE_NPM_PUBLISH: "true", RELEASE_BREAKING: "major", NPM_TOKEN: TOKEN, NPM_CONFIG_IGNORE_SCRIPTS: "true" };
}
