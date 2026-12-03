const assert = require("node:assert/strict");
const childProcess = require("node:child_process");
const { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const { devDependencies } = require("../package.json");
const script = require.resolve("./peer-compatibility.cjs");

test("peer checks reuse only the configured cache across runs", t => {
    const cache = mkdtempSync(path.join(root, "node_modules", ".peer-cache-test-"));
    const cacheVariable = "PEER_COMPATIBILITY_NPM_CACHE";
    const previousCache = process.env[cacheVariable];
    t.after(() => {
        if (previousCache === undefined) delete process.env[cacheVariable];
        else process.env[cacheVariable] = previousCache;
        rmSync(cache, { recursive: true, force: true });
    });

    let workspace;
    const cachedDownload = path.join(cache, "download");
    const installs = [];
    t.mock.method(childProcess, "execFileSync", (command, args, { cwd, env }) => {
        if (command !== "npm") return;
        if (args[0] === "pack") {
            workspace = args[args.indexOf("--pack-destination") + 1];
            assert.deepEqual(readdirSync(workspace), []);
            return JSON.stringify([{ filename: "cycle-cropper.tgz" }]);
        }
        if (args[0] !== "install") return;
        const expectedCache = process.env[cacheVariable] ? cache : path.join(workspace, "cache");
        assert.equal(env.npm_config_cache, expectedCache);
        assert.deepEqual(readdirSync(cwd), ["package.json"]);
        assert.equal(path.dirname(cwd), workspace);
        assert.ok(args.includes(path.join(workspace, "cycle-cropper.tgz")));
        assert.ok(args.includes(`jsdom@${devDependencies.jsdom}`));
        assert.equal(args.includes("--prefer-offline"), expectedCache === cache);
        mkdirSync(expectedCache, { recursive: true });
        writeFileSync(path.join(expectedCache, "download"), "cached");
        installs.push(cwd);
        const runVersion = args.find(arg => arg.startsWith("@cycle/run@"));
        assert.ok(["@cycle/run@5.0.0", "@cycle/run@5.1.0", "@cycle/run@5.2.0"].includes(runVersion));
        if (runVersion !== "@cycle/run@5.2.0") {
            throw Object.assign(new Error("Peer dependency conflict"), {
                stderr: 'npm error ERESOLVE peer @cycle/run@"^5.2.0" from cycle-cropper@1.1.18'
            });
        }
    });

    const workspaces = [undefined, path.relative(process.cwd(), cache), cache].map(cacheSetting => {
        if (cacheSetting === undefined) delete process.env[cacheVariable];
        else process.env[cacheVariable] = cacheSetting;
        if (cacheSetting === cache) assert.ok(existsSync(cachedDownload));
        installs.length = 0;
        delete require.cache[script];
        require(script);
        assert.ok(installs.length > 0);
        assert.equal(new Set(installs).size, installs.length);
        assert.equal(existsSync(workspace), false);
        return workspace;
    });
    assert.equal(new Set(workspaces).size, 3);
    assert.ok(existsSync(cachedDownload));
});
