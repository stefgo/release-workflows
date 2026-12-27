// Asking GitHub's git what exists, with a token and without a checkout.

import { execFileSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

// The token goes in through the environment: as part of the address it would
// be in the message of every error.
export function remoteGit({ repo, server = "https://github.com", token, env = process.env }) {
    const remote = `${server}/${repo}.git`;
    const gitEnv = {
        ...env,
        GIT_TERMINAL_PROMPT: "0",
        GIT_CONFIG_COUNT: "1",
        GIT_CONFIG_KEY_0: "http.extraHeader",
        GIT_CONFIG_VALUE_0: `Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`,
    };
    const git = (...args) =>
        execFileSync("git", args, { env: gitEnv, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    // The hashes of the matching refs, by name. --refs leaves out the "^{}"
    // lines of annotated tags.
    const refs = (...names) => {
        const lines = git("ls-remote", "--refs", remote, ...names).split("\n").filter(Boolean);
        return Object.fromEntries(lines.map((line) => line.split("\t").reverse()));
    };
    return { remote, git, refs };
}

// What stops a workflow is often GitHub itself, so one refusal is no answer.
export async function ask(question, wait = 5000) {
    for (let attempt = 1; ; attempt++) {
        try {
            return await question();
        } catch (error) {
            if (attempt === 3) throw error;
            await sleep(wait);
        }
    }
}
