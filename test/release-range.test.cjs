const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { mkdtempSync, rmSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const releaseRange = path.resolve(__dirname, "../.github/scripts/release-range.cjs");

function createHistory(t) {
    const cwd = mkdtempSync(path.resolve(__dirname, ".release-range-"));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));

    const git = (...args) =>
        execFileSync(
            "git",
            [
                "-c",
                "commit.gpgSign=false",
                "-c",
                "tag.gpgSign=false",
                "-c",
                "user.name=Release Test",
                "-c",
                "user.email=release@example.com",
                ...args
            ],
            {
                cwd,
                encoding: "utf8"
            }
        ).trim();
    git("init", "--quiet", "--initial-branch=main");

    const commit = subject => git("commit", "--quiet", "--allow-empty", "-m", subject);
    const range = () => execFileSync(process.execPath, [releaseRange], { cwd, encoding: "utf8" }).trim();
    const notes = () => git("log", "--no-merges", "--format=%s", range()).split("\n");
    return { git, commit, range, notes };
}

test("release notes skip invalid tags and tags outside the first-parent history", t => {
    const { git, commit, range, notes } = createHistory(t);
    commit("Previous release");
    git("tag", "-m", "Previous release", "v1.1.17");
    commit("Retain this change");
    git("tag", "v1-scratch");
    git("checkout", "--quiet", "-b", "side");
    commit("Side branch change");
    git("tag", "v2.0.0");
    git("checkout", "--quiet", "main");
    git("merge", "--quiet", "--no-ff", "side", "-m", "Merge side");
    commit("Current release");
    git("tag", "v1.1.18");

    assert.equal(range(), `${git("rev-parse", "v1.1.17^{}")}..HEAD`);
    assert.deepEqual(notes().sort(), ["Current release", "Retain this change", "Side branch change"]);
});

test("release notes cover full history when all prior tags are invalid", t => {
    const { git, commit, range, notes } = createHistory(t);
    commit("First change");
    git("tag", "v01.1.17");
    commit("Second change");
    git("tag", "v1-scratch");
    commit("First release");
    git("tag", "v1.1.18");

    assert.equal(range(), "HEAD");
    assert.deepEqual(notes(), ["First release", "Second change", "First change"]);
});

test("release notes accept a previous prerelease tag with build metadata", t => {
    const { git, commit, range } = createHistory(t);
    commit("Release candidate");
    git("tag", "v1.1.18-rc.1+build.2");
    commit("Current release");
    git("tag", "v1.1.18");

    assert.equal(range(), `${git("rev-parse", "HEAD^")}..HEAD`);
});
