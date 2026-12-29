const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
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

test("the TypeScript build includes the root declaration file", () => {
    const compiler = path.resolve("node_modules/typescript/bin/tsc");
    const files = execFileSync(process.execPath, [compiler, "--listFilesOnly"], { encoding: "utf8" });
    assert.ok(files.split(/\r?\n/).some(file => path.resolve(file) === path.resolve("index.d.ts")));
});
