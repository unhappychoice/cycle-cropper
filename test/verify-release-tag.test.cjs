const assert = require("node:assert/strict");
const test = require("node:test");
const verifyReleaseTag = require("../.github/scripts/verify-release-tag.cjs");

test("release tags match stable and prerelease versions exactly", () => {
    verifyReleaseTag("1.2.3", "v1.2.3");
    verifyReleaseTag("1.2.3-rc.1", "v1.2.3-rc.1");
});

test("release tags cannot bypass an invalid manifest version", () => {
    assert.throws(() => verifyReleaseTag("1.02.3", "v1.02.3"), /valid SemVer version/);
});

test("release tags require the v prefix and the full manifest version", () => {
    ["1.2.3", "v1.2.4", "v1.2.3-rc.1", undefined].forEach(tag => {
        assert.throws(() => verifyReleaseTag("1.2.3", tag), /must match package.json/);
    });
});
