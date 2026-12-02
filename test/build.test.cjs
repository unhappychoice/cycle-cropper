const assert = require("node:assert/strict");
const { statSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { main, types } = require("../package.json");

test("the TypeScript build emits both package entry points", () => {
    [main, types].forEach(entry => {
        const file = statSync(path.resolve(__dirname, "..", entry));
        assert.ok(file.isFile() && file.size > 0, `Expected a non-empty file at ${entry}`);
    });
});
