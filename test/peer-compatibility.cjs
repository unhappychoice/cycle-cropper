const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { compare, minVersion, satisfies } = require("semver");
const manifest = require("../package.json");

const root = path.join(__dirname, "..");
const jsdomVersion = manifest.devDependencies.jsdom;
const domRange = manifest.peerDependencies["@cycle/dom"];
const domFixtures = ["22.2.0", "22.3.0", "22.4.0", "22.6.0", "22.7.0", "22.8.0", "23.0.0", "23.1.0"];
const domMinimums = domRange.split("||").map(branch => minVersion(branch)?.version);
const domVersions = [...new Set([...domMinimums, ...domFixtures].filter(version => satisfies(version, domRange)))].sort(
    compare
);
assert.ok(domVersions.length > 0, `No supported version for @cycle/dom peer range "${domRange}"`);
const runRange = manifest.peerDependencies["@cycle/run"];
const runMinimum = minVersion(runRange)?.version;
assert.ok(runMinimum, `No minimum version for @cycle/run peer range "${runRange}"`);
const rejectedRunVersions = ["5.0.0", "5.1.0"];
rejectedRunVersions.forEach(version => {
    assert.ok(!satisfies(version, runRange), `@cycle/run@${version} satisfies peer range "${runRange}"`);
});

const workspace = mkdtempSync(path.join(tmpdir(), "cycle-cropper-consumer-"));
const cache = process.env.PEER_COMPATIBILITY_NPM_CACHE;
const env = {
    ...process.env,
    npm_config_cache: cache ? path.resolve(cache) : path.join(workspace, "cache")
};
const cacheFlags = cache ? ["--prefer-offline"] : [];
const compiler = path.join(root, "node_modules", ".bin", "tsc");

function withConsumer(tarball, domVersion, runVersion, stdio, check = () => {}) {
    const cwd = path.join(workspace, `dom-${domVersion}-run-${runVersion}`);
    mkdirSync(cwd);
    try {
        installConsumer(cwd, tarball, domVersion, runVersion, stdio);
        check(cwd);
    } finally {
        rmSync(cwd, { recursive: true, force: true });
    }
}

function installConsumer(cwd, tarball, domVersion, runVersion, stdio) {
    writeFileSync(
        path.join(cwd, "package.json"),
        JSON.stringify({
            name: "cycle-cropper-consumer",
            private: true
        })
    );
    execFileSync(
        "npm",
        [
            "install",
            "--strict-peer-deps",
            "--no-audit",
            "--no-fund",
            ...cacheFlags,
            tarball,
            `@cycle/dom@${domVersion}`,
            `@cycle/run@${runVersion}`,
            `jsdom@${jsdomVersion}`
        ],
        { cwd, env, stdio, encoding: "utf8" }
    );
}

try {
    const [{ filename }] = JSON.parse(
        execFileSync("npm", ["pack", "--json", "--pack-destination", workspace], { cwd: root, env, encoding: "utf8" })
    );
    const tarball = path.join(workspace, filename);
    rejectedRunVersions.forEach(version => {
        console.log(`Checking that @cycle/run@${version} is rejected`);
        assert.throws(
            () => withConsumer(tarball, domVersions[0], version, "pipe"),
            error => {
                assert.match(error.stderr ?? "", /\bERESOLVE\b/);
                assert.match(error.stderr, /peer @cycle\/run@"[^"\r\n]+" from cycle-cropper@/);
                return true;
            }
        );
    });
    domVersions.forEach(version => {
        console.log(`Testing @cycle/dom@${version} with @cycle/run@${runMinimum}`);
        withConsumer(tarball, version, runMinimum, "inherit", checkConsumer);
    });
} finally {
    rmSync(workspace, { recursive: true, force: true });
}

function checkConsumer(cwd) {
    const options = { cwd, env, stdio: "inherit" };
    ["render.cjs", "tsconfig.json"].forEach(file => {
        copyFileSync(path.join(__dirname, file), path.join(cwd, file));
    });
    copyFileSync(path.join(__dirname, "fixtures", "consumer.ts.txt"), path.join(cwd, "consumer.ts"));
    execFileSync(compiler, ["-p", "tsconfig.json"], options);
    execFileSync(process.execPath, ["render.cjs"], options);
}
