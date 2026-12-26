#!/usr/bin/env node
// The two ends of the separate build in .github/workflows/release.yml, started
// inside the project. Needs nothing installed.
//
//   build.mjs build <directory>   builds and puts what is released there
//   build.mjs take <directory>    takes it over into the project

import { build, copyOutputs, outputs } from "./lib/build.mjs";
import { list } from "./lib/version.mjs";

const [step, directory] = process.argv.slice(2);
const cwd = process.cwd();
const assets = list(process.env.RELEASE_ASSETS);
const npmPublish = process.env.RELEASE_NPM_PUBLISH === "true";

try {
    if (!directory) throw new Error("Usage: build.mjs build|take <directory>");
    if (step === "build") {
        build({
            cwd,
            to: directory,
            tag: process.env.RELEASE_TAG,
            versionFiles: list(process.env.RELEASE_VERSION_FILES),
            buildCommand: process.env.RELEASE_BUILD_COMMAND,
            assets,
            npmPublish,
        });
    } else if (step === "take") {
        copyOutputs(outputs({ assets, npmPublish }), directory, cwd);
    } else {
        throw new Error(`'${step}' is neither build nor take.`);
    }
} catch (error) {
    console.log(`::error::${error.message}`);
    process.exit(1);
}
