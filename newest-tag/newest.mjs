#!/usr/bin/env node
// The script of action.yml. Fails when the tags cannot be read: nothing is
// published then, which is better than a `latest` that guesses.

import { appendFileSync } from "node:fs";
import { newest } from "../lib/newest.mjs";
import { ask, remoteGit } from "../lib/remote.mjs";

const { env } = process;
const TAG = "refs/tags/";
const ref = env.GITHUB_REF ?? "";

try {
    let answer = { latest: false, minor: false };
    if (ref.startsWith(TAG)) {
        const { refs } = remoteGit({ repo: env.GITHUB_REPOSITORY, server: env.GITHUB_SERVER_URL, token: env.TOKEN });
        const tag = ref.slice(TAG.length);
        answer = await ask(
            () => newest(tag, Object.keys(refs(`${TAG}v*`)).map((name) => name.slice(TAG.length))),
            Number(env.ASK_WAIT_MS ?? 5000),
        );
    }
    console.log(`${ref}: latest=${answer.latest}, minor=${answer.minor}`);
    if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `latest=${answer.latest}\nminor=${answer.minor}\n`);
} catch (error) {
    console.log(`::error::Whether ${ref} is the newest version could not be found out, so nothing is tagged. ${error.message.split("\n").join(" ")}`);
    process.exitCode = 1;
}
