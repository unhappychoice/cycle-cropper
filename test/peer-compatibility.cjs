const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { minVersion, satisfies } = require("semver");
const manifest = require("../package.json");

const root = path.join(__dirname, "..");
const jsdomVersion = manifest.devDependencies.jsdom;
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
const versions = ["22.2.0", "22.3.0", "22.4.0", "22.6.0", "22.7.0", "22.8.0", "23.0.0", "23.1.0"];

function withConsumer(domVersion, runVersion, check) {
    const cwd = path.join(workspace, `dom-${domVersion}-run-${runVersion}`);
    mkdirSync(cwd);
    try {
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
            () => withConsumer("23.1.0", version, cwd => installConsumer(cwd, tarball, "23.1.0", version, "pipe")),
            error => {
                assert.match(error.stderr ?? "", /\bERESOLVE\b/);
                assert.match(error.stderr, /peer @cycle\/run@"[^"\r\n]+" from cycle-cropper@/);
                return true;
            }
        );
    });
    versions.forEach(version => {
        console.log(`Testing @cycle/dom@${version} with @cycle/run@${runMinimum}`);
        withConsumer(version, runMinimum, cwd => {
            installConsumer(cwd, tarball, version, runMinimum, "inherit");
            const options = { cwd, env, stdio: "inherit" };
            ["render.cjs", "tsconfig.json"].forEach(file => {
                copyFileSync(path.join(__dirname, file), path.join(cwd, file));
            });
            copyFileSync(path.join(__dirname, "fixtures", "consumer.ts.txt"), path.join(cwd, "consumer.ts"));
            execFileSync(compiler, ["-p", "tsconfig.json"], options);
            execFileSync(process.execPath, ["render.cjs"], options);
        });
    });
} finally {
    rmSync(workspace, { recursive: true, force: true });
}
