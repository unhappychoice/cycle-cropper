const { execFileSync } = require("node:child_process");
const { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const jsdomVersion = require("../package.json").devDependencies.jsdom;
const workspace = mkdtempSync(path.join(root, "node_modules", ".consumer-"));
const cache = process.env.PEER_COMPATIBILITY_NPM_CACHE;
const env = {
    ...process.env,
    npm_config_cache: cache ? path.resolve(cache) : path.join(workspace, "cache")
};
const cacheFlags = cache ? ["--prefer-offline"] : [];
const compiler = path.join(root, "node_modules", ".bin", "tsc");
const versions = ["22.2.0", "22.3.0", "22.4.0", "22.6.0", "22.7.0", "22.8.0", "23.0.0", "23.1.0"];

try {
    const [{ filename }] = JSON.parse(
        execFileSync("npm", ["pack", "--json", "--pack-destination", workspace], { cwd: root, env, encoding: "utf8" })
    );
    const tarball = path.join(workspace, filename);
    versions.forEach(version => {
        const cwd = path.join(workspace, version);
        const options = { cwd, env, stdio: "inherit" };
        mkdirSync(cwd);
        writeFileSync(
            path.join(cwd, "package.json"),
            JSON.stringify({
                name: "cycle-cropper-consumer",
                private: true
            })
        );
        console.log(`Testing @cycle/dom@${version}`);
        execFileSync(
            "npm",
            [
                "install",
                "--strict-peer-deps",
                "--no-audit",
                "--no-fund",
                ...cacheFlags,
                tarball,
                `@cycle/dom@${version}`,
                `jsdom@${jsdomVersion}`
            ],
            options
        );
        ["render.cjs", "tsconfig.json"].forEach(file => {
            copyFileSync(path.join(__dirname, file), path.join(cwd, file));
        });
        copyFileSync(path.join(__dirname, "fixtures", "consumer.ts.txt"), path.join(cwd, "consumer.ts"));
        execFileSync(compiler, ["-p", "tsconfig.json"], options);
        execFileSync(process.execPath, ["render.cjs"], options);
    });
} finally {
    rmSync(workspace, { recursive: true, force: true });
}
