const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");

["test", "package", "docs"].forEach(workflow => {
    test(`${workflow} workflow pins external actions to commits with release comments`, () => {
        const yaml = readFileSync(`.github/workflows/${workflow}.yml`, "utf8");
        const actions = Array.from(yaml.matchAll(/^ *(?:- +)?uses: +(.+)$/gm), match => match[1]);
        const external = actions.filter(action => !action.startsWith("./"));
        assert.ok(external.length > 0, "Expected external actions");
        external.forEach(action => assert.match(action, /^[^@#\s]+@[0-9a-f]{40} +# v\d+\.\d+\.\d+$/));
    });
});
