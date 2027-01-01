const assert = require("node:assert/strict");
const { valid } = require("semver");

function verifyReleaseTag(version, tag) {
    assert.ok(/^[0-9]/.test(version) && valid(version), "package.json must contain a valid SemVer version");
    assert.equal(tag, `v${version}`, "The release tag must match package.json");
}

if (require.main === module) {
    verifyReleaseTag(require("../../package.json").version, process.env.GITHUB_REF_NAME);
}

module.exports = verifyReleaseTag;
