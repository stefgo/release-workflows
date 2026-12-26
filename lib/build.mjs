// Building in a job of its own. What runs there -- the project's npm packages
// and their install scripts -- is code from elsewhere, so that job may only
// read. It hands over files, and the job that releases takes the named ones
// and nothing else.

import { execFileSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, normalize } from "node:path";
import { setVersion } from "./version.mjs";

// What a library publishes that is not in the repository.
export const PACKAGE_OUTPUT = "dist";

// The paths a build hands over: the attached files, and dist of a library.
export function outputs({ assets, npmPublish }) {
    const paths = [...assets, ...(npmPublish ? [PACKAGE_OUTPUT] : [])];
    for (const path of paths) {
        if (isAbsolute(path) || /[*?[\]{}]/.test(path) || normalize(path).split(/[\\/]/).includes("..")) {
            throw new Error(`'${path}' is not a path inside the project. release_assets takes plain paths, no patterns.`);
        }
    }
    return paths;
}

// A link could point at a file the build was never meant to hand over.
function refuseLinks(path, name) {
    const stat = lstatSync(path);
    if (stat.isDirectory()) {
        for (const entry of readdirSync(path)) refuseLinks(join(path, entry), join(name, entry));
    } else if (!stat.isFile()) {
        throw new Error(`'${name}' is neither a file nor a directory.`);
    }
}

// Copies the named paths from one directory to the other and leaves the rest.
export function copyOutputs(paths, from, to) {
    for (const path of paths) {
        const source = join(from, path);
        if (!existsSync(source)) throw new Error(`The build did not produce '${path}'.`);
        refuseLinks(source, path);
        mkdirSync(dirname(join(to, path)), { recursive: true });
        cpSync(source, join(to, path), { recursive: true });
    }
}

// The version files as they will be released: a build writes the version into
// what it produces. The root package.json is semantic-release's in a release.
export function writeVersions(cwd, versionFiles, version) {
    const own = ["package.json", "package-lock.json"].filter((file) => existsSync(join(cwd, file)));
    for (const file of new Set([...own, ...versionFiles])) {
        const path = join(cwd, file);
        writeFileSync(path, setVersion(file, readFileSync(path, "utf8"), version));
    }
}

export function build({ cwd, to, tag, versionFiles, buildCommand, assets, npmPublish }, env = process.env) {
    const paths = outputs({ assets, npmPublish });
    const version = tag.replace(/^v/, "");
    writeVersions(cwd, versionFiles, version);
    const run = (command) =>
        execFileSync("bash", ["-euo", "pipefail", "-c", command], {
            cwd,
            env: { ...env, RELEASE_VERSION: version, RELEASE_TAG: tag },
            stdio: "inherit",
        });
    if (buildCommand) run(buildCommand);
    // What npm publish would run by itself; it publishes without scripts.
    if (npmPublish) run("npm ci\nnpm run prepublishOnly --if-present");
    copyOutputs(paths, cwd, to);
}
