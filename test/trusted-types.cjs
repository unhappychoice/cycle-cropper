const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createServer } = require("node:http");
const { once } = require("node:events");
const { join } = require("node:path");
const { test } = require("node:test");
const { build } = require("esbuild");
const { chromium } = require("playwright");

const html = `<!doctype html>
<link rel="stylesheet" href="/cropper.css">
<div id="app"></div>
<div id="preview" style="width:100px;height:100px;overflow:hidden">Original <button>Preview</button></div>
<script src="/app.js"></script>`;

test("mounts, exports, replaces and restores previews with Trusted Types enforced", { timeout: 30000 }, async t => {
    const { outputFiles } = await build({
        entryPoints: [join(__dirname, "fixtures/trusted-types.cjs")],
        bundle: true,
        write: false
    });
    const css = readFileSync(require.resolve("cropperjs/dist/cropper.css"));
    const server = createServer((request, response) => {
        if (request.url === "/app.js") {
            response.writeHead(200, { "Content-Type": "application/javascript" }).end(outputFiles[0].contents);
        } else if (request.url === "/cropper.css") {
            response.writeHead(200, { "Content-Type": "text/css" }).end(css);
        } else {
            response
                .writeHead(200, {
                    "Content-Type": "text/html",
                    "Content-Security-Policy": "require-trusted-types-for 'script'; trusted-types 'none'"
                })
                .end(html);
        }
    });
    server.listen(0, "127.0.0.1");
    t.after(() => server.close());
    await once(server, "listening");
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const url = `http://127.0.0.1:${server.address().port}`;
    for (const preview of [undefined, "#preview"]) {
        const page = await browser.newPage();
        const errors = [];
        page.on("pageerror", error => errors.push(error.message));
        await page.goto(url);
        await page.evaluate(preview => {
            window.violations = [];
            document.addEventListener("securitypolicyviolation", event =>
                window.violations.push(event.effectiveDirective)
            );
            window.mountCropper(preview);
        }, preview);
        await page.waitForFunction(() => window.cropperTest.readyCount() === 1);
        await page.evaluate(() => window.cropperTest.exportPNG());
        await page.waitForFunction(() => window.cropperTest.result());
        const png = await page.evaluate(async () => {
            const { ok, blob } = window.cropperTest.result();
            if (!ok) return null;
            return { type: blob.type, signature: Array.from(new Uint8Array(await blob.slice(0, 8).arrayBuffer())) };
        });
        assert.deepEqual(png, { type: "image/png", signature: [137, 80, 78, 71, 13, 10, 26, 10] });
        if (preview) {
            await page.evaluate(() => window.cropperTest.replace());
            await page.waitForFunction(() => window.cropperTest.readyCount() === 2);
            assert.equal(await page.evaluate(() => window.cropperTest.replacementVisible()), true);
        }
        assert.equal(await page.evaluate(() => window.cropperTest.dispose()), true);
        assert.deepEqual(await page.evaluate(() => window.violations), []);
        assert.deepEqual(errors, []);
        await page.close();
    }
});
