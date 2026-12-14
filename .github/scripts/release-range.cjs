const { execFileSync } = require("node:child_process");
const { valid } = require("semver");

const history = execFileSync(
    "git",
    [
        "log",
        "--first-parent",
        "--decorate=full",
        "--decorate-refs=refs/tags/",
        "--format=%H%x09%(decorate:prefix=,suffix=,separator=%x09,tag=)",
        "HEAD",
        "--"
    ],
    { encoding: "utf8" }
);
const previousRelease = history
    .split("\n")
    .slice(1)
    .map(line => line.split("\t"))
    .find(([, ...refs]) => refs.some(ref => /^refs\/tags\/v[0-9]/.test(ref) && valid(ref.slice("refs/tags/v".length))));

process.stdout.write(previousRelease ? `${previousRelease[0]}..HEAD\n` : "HEAD\n");
