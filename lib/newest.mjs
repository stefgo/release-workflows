// Which moving image tags a version may take: `latest` belongs to the highest
// stable version, "1.3" to the highest of 1.3. Without the question, building
// an older tag again would move both back.

import { compareBase } from "./checks.mjs";

const STABLE = /^v\d+\.\d+\.\d+$/;

export function newest(tag, tags) {
    if (!STABLE.test(tag)) return { latest: false, minor: false };
    const versions = tags.filter((t) => STABLE.test(t)).map((t) => t.slice(1));
    const version = tag.slice(1);
    // A list without the tag that is being built is not the whole list.
    if (!versions.includes(version)) throw new Error(`${tag} is not among the tags of the repository.`);
    const line = version.slice(0, version.lastIndexOf(".") + 1);
    const highest = (candidates) => candidates.every((other) => compareBase(other, version) <= 0);
    return { latest: highest(versions), minor: highest(versions.filter((v) => v.startsWith(line))) };
}
