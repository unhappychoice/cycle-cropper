const assert = require("node:assert/strict");
const childProcess = require("node:child_process");
const fs = require("node:fs");
const { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } = fs;
const { createRequire } = require("node:module");
const path = require("node:path");
const test = require("node:test");
const { minVersion, satisfies } = require("semver");

const root = path.resolve(__dirname, "..");
const { peerDependencies } = require("../package.json");
const script = require.resolve("./peer-compatibility.cjs");

test("peer checks isolate consumers while sharing jsdom and reusing the configured cache", t => {
    assert.ok(require.resolve("cropperjs").startsWith(path.join(root, "node_modules") + path.sep));
    const cache = mkdtempSync(path.join(root, "node_modules", ".peer-cache-test-"));
    const cacheVariable = "PEER_COMPATIBILITY_NPM_CACHE";
    const previousCache = process.env[cacheVariable];
    t.after(() => {
        if (previousCache === undefined) delete process.env[cacheVariable];
        else process.env[cacheVariable] = previousCache;
        rmSync(cache, { recursive: true, force: true });
    });

    let workspace;
    const runRange = peerDependencies["@cycle/run"];
    const runMinimum = minVersion(runRange).version;
    const cachedDownload = path.join(cache, "download");
    const installs = [];
    const runtimeChecks = [];
    t.mock.method(childProcess, "execFileSync", (command, args, { cwd, env }) => {
        if (command === process.execPath) {
            assert.deepEqual(args, ["render.cjs", require.resolve("jsdom")]);
            assert.equal(env.NODE_PATH, "");
            const consumerRequire = createRequire(path.join(cwd, "render.cjs"));
            const packageRequire = createRequire(path.join(cwd, "node_modules", "cycle-cropper", "dist", "index.js"));
            [consumerRequire, packageRequire].forEach(resolveFrom => {
                ["cropperjs", ...Object.keys(peerDependencies), "jsdom"].forEach(dependency => {
                    assert.throws(() => resolveFrom.resolve(dependency), { code: "MODULE_NOT_FOUND" });
                });
            });
            runtimeChecks.push(cwd);
            return;
        }
        if (command !== "npm") {
            assert.equal(command, path.join(root, "node_modules", ".bin", "tsc"));
            assert.equal(
                fs.readFileSync(path.join(cwd, "consumer.ts"), "utf8"),
                fs.readFileSync(path.join(__dirname, "consumer.ts"), "utf8")
            );
            return;
        }
        if (args[0] === "pack") {
            workspace = args[args.indexOf("--pack-destination") + 1];
            assert.deepEqual(readdirSync(workspace), []);
            writeFileSync(path.join(workspace, "cycle-cropper.tgz"), "packed");
            return JSON.stringify([{ filename: "cycle-cropper.tgz" }]);
        }
        if (args[0] !== "install") return;
        const expectedCache = process.env[cacheVariable] ? cache : path.join(workspace, "cache");
        assert.equal(env.npm_config_cache, expectedCache);
        assert.deepEqual(readdirSync(cwd), ["package.json"]);
        assert.equal(path.dirname(cwd), workspace);
        const tarball = path.join(workspace, "cycle-cropper.tgz");
        assert.ok(args.includes(tarball));
        assert.ok(existsSync(tarball));
        installs.forEach(previous => assert.equal(existsSync(previous), false));
        if (installs.length > 0) assert.ok(existsSync(path.join(expectedCache, "download")));
        assert.ok(!args.some(arg => /^jsdom(@|$)/.test(arg)));
        assert.equal(args.includes("--prefer-offline"), expectedCache === cache);
        mkdirSync(expectedCache, { recursive: true });
        writeFileSync(path.join(expectedCache, "download"), "cached");
        mkdirSync(path.join(cwd, "node_modules"));
        installs.push(cwd);
        const runVersion = args.find(arg => arg.startsWith("@cycle/run@")).slice("@cycle/run@".length);
        if (!satisfies(runVersion, runRange)) {
            throw Object.assign(new Error("Peer dependency conflict"), {
                stderr: `npm error ERESOLVE peer @cycle/run@"${runRange}" from cycle-cropper@1.1.18`
            });
        }
        assert.equal(runVersion, runMinimum);
    });

    const workspaces = [undefined, path.relative(process.cwd(), cache), cache].map(cacheSetting => {
        if (cacheSetting === undefined) delete process.env[cacheVariable];
        else process.env[cacheVariable] = cacheSetting;
        if (cacheSetting === cache) assert.ok(existsSync(cachedDownload));
        installs.length = 0;
        runtimeChecks.length = 0;
        delete require.cache[script];
        require(script);
        assert.deepEqual(runtimeChecks, installs.slice(2));
        assert.ok(runtimeChecks.length > 0);
        assert.equal(new Set(installs).size, installs.length);
        assert.equal(existsSync(workspace), false);
        return workspace;
    });
    assert.equal(new Set(workspaces).size, 3);
    assert.ok(existsSync(cachedDownload));
});

test("peer checks remove the consumer before the workspace when a check fails", t => {
    let workspace;
    let failedConsumer;
    const failure = new Error("Type check failed");
    const runRange = peerDependencies["@cycle/run"];
    const remove = t.mock.method(fs, "rmSync");
    t.mock.method(childProcess, "execFileSync", (command, args, { cwd }) => {
        if (args[0] === "pack") {
            workspace = args[args.indexOf("--pack-destination") + 1];
            return JSON.stringify([{ filename: "cycle-cropper.tgz" }]);
        }
        if (command !== "npm") {
            failedConsumer = cwd;
            throw failure;
        }
        const runVersion = args.find(arg => arg.startsWith("@cycle/run@")).slice("@cycle/run@".length);
        if (!satisfies(runVersion, runRange)) {
            throw Object.assign(new Error("Peer dependency conflict"), {
                stderr: `npm error ERESOLVE peer @cycle/run@"${runRange}" from cycle-cropper@1.1.18`
            });
        }
        mkdirSync(path.join(cwd, "node_modules"));
    });

    delete require.cache[script];
    assert.throws(
        () => require(script),
        error => error === failure
    );
    assert.deepEqual(
        remove.mock.calls.slice(-2).map(call => call.arguments[0]),
        [failedConsumer, workspace]
    );
    assert.equal(existsSync(failedConsumer), false);
});

test("peer checks follow the minimum in the declared range", t => {
    const originalRange = peerDependencies["@cycle/run"];
    t.after(() => {
        peerDependencies["@cycle/run"] = originalRange;
    });

    const installs = [];
    t.mock.method(childProcess, "execFileSync", (command, args) => {
        if (command !== "npm") return;
        if (args[0] === "pack") return JSON.stringify([{ filename: "cycle-cropper.tgz" }]);
        const runVersion = args.find(arg => arg.startsWith("@cycle/run@"));
        installs.push(runVersion);
        if (["@cycle/run@5.0.0", "@cycle/run@5.1.0"].includes(runVersion)) {
            throw Object.assign(new Error("Peer dependency conflict"), {
                stderr: `npm error ERESOLVE peer @cycle/run@"${peerDependencies["@cycle/run"]}" from cycle-cropper@1.1.18`
            });
        }
    });

    [
        [">=5.2.0 <6.0.0", "@cycle/run@5.2.0"],
        [">=5.3.0 <6.0.0", "@cycle/run@5.3.0"]
    ].forEach(([range, minimum]) => {
        peerDependencies["@cycle/run"] = range;
        installs.length = 0;
        delete require.cache[script];
        require(script);
        assert.deepEqual(installs.slice(0, 2), ["@cycle/run@5.0.0", "@cycle/run@5.1.0"]);
        assert.deepEqual([...new Set(installs.slice(2))], [minimum]);
    });
});

test("peer checks fail before packing when a rejection fixture satisfies the declared range", t => {
    const originalRange = peerDependencies["@cycle/run"];
    t.after(() => {
        peerDependencies["@cycle/run"] = originalRange;
    });
    peerDependencies["@cycle/run"] = ">=5.1.0 <6.0.0";
    delete require.cache[script];
    const exec = t.mock.method(childProcess, "execFileSync", () => {});

    assert.throws(() => require(script), /@cycle\/run@5\.1\.0 satisfies peer range/);
    assert.equal(exec.mock.callCount(), 0);
});

test("peer checks select supported Cycle DOM fixtures and each branch minimum", t => {
    const originalRange = peerDependencies["@cycle/dom"];
    t.after(() => {
        peerDependencies["@cycle/dom"] = originalRange;
    });

    const positive = [];
    const negative = [];
    const runRange = peerDependencies["@cycle/run"];
    t.mock.method(childProcess, "execFileSync", (command, args) => {
        if (command !== "npm") return;
        if (args[0] === "pack") return JSON.stringify([{ filename: "cycle-cropper.tgz" }]);
        const domVersion = args.find(arg => arg.startsWith("@cycle/dom@")).slice("@cycle/dom@".length);
        const runVersion = args.find(arg => arg.startsWith("@cycle/run@")).slice("@cycle/run@".length);
        assert.ok(satisfies(domVersion, peerDependencies["@cycle/dom"]), `Unsupported Cycle DOM version ${domVersion}`);
        if (satisfies(runVersion, runRange)) {
            positive.push(domVersion);
            return;
        }
        negative.push(domVersion);
        throw Object.assign(new Error("Peer dependency conflict"), {
            stderr: `npm error ERESOLVE peer @cycle/run@"${runRange}" from cycle-cropper@1.1.18`
        });
    });

    [
        ["^22.2.0 || ^23.0.0", ["22.2.0", "22.3.0", "22.4.0", "22.6.0", "22.7.0", "22.8.0", "23.0.0", "23.1.0"]],
        ["^23.0.0", ["23.0.0", "23.1.0"]],
        [">=22.5.0 <23.0.0 || ~23.0.1", ["22.5.0", "22.6.0", "22.7.0", "22.8.0", "23.0.1"]]
    ].forEach(([range, expected]) => {
        peerDependencies["@cycle/dom"] = range;
        positive.length = 0;
        negative.length = 0;
        delete require.cache[script];
        require(script);
        assert.deepEqual(positive, expected);
        assert.equal(negative.length, 2);
    });
});
