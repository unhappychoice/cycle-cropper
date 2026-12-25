const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } = require("node:fs");
const { once } = require("node:events");
const { join, resolve } = require("node:path");
const { setImmediate } = require("node:timers/promises");
const { test } = require("node:test");
const { JSDOM, VirtualConsole } = require("jsdom");

test("the README example mounts a cropper and applies its initial image URL", async t => {
    const readme = readFileSync("README.md", "utf8");
    const sourceSetup = readme.split("### Stylesheet setup for source builds\n")[1];
    const declaration = sourceSetup.match(/```ts\n([\s\S]*?)```/)[1];
    const example = compileExample(t, sourceSetup.match(/```typescript\n([\s\S]*?)```/)[1], declaration);
    const errors = [];
    const virtualConsole = new VirtualConsole().on("jsdomError", error => errors.push(error));
    const markup = sourceSetup.match(/```html\n([\s\S]*?)```/)[1];
    const page = new JSDOM(markup, { pretendToBeVisual: true, virtualConsole });
    t.after(() => page.window.close());
    await once(page.window, "DOMContentLoaded");

    global.window = page.window;
    global.document = page.window.document;
    global.MutationObserver = page.window.MutationObserver;
    const originalCustomEvent = global.CustomEvent;
    global.CustomEvent = page.window.CustomEvent;
    require.extensions[".css"] = () => undefined;
    t.after(() => {
        delete global.window;
        delete global.document;
        delete global.MutationObserver;
        global.CustomEvent = originalCustomEvent;
        delete require.extensions[".css"];
    });

    require(example);
    await setImmediate();

    assert.equal(document.querySelector("#app h1").textContent, "Image Cropper");
    const image = document.querySelector("#app img[id^=cropper-image-]");
    assert.match(image.getAttribute("src"), /^data:image\/svg\+xml,/);
    assert.equal(image.nextElementSibling.src, image.src);

    // jsdom leaves image decoding to an optional canvas implementation.
    image.nextElementSibling.dispatchEvent(new window.Event("load"));
    const sizingImage = document.body.lastElementChild;
    sizingImage.width = 320;
    sizingImage.height = 240;
    sizingImage.dispatchEvent(new window.Event("load"));

    assert.ok(document.querySelector("#app .cropper-container .cropper-canvas"));
    assert.deepEqual(errors, []);
});

test("the aspect ratio, PNG export and default options examples compile in strict mode", t => {
    const readme = readFileSync("README.md", "utf8");
    const guide = readFileSync("docs/troubleshooting.md", "utf8");
    const snippet = heading =>
        readme
            .split(`### ${heading}\n`)[1]
            .split("\n### ")[0]
            .match(/```typescript\n([\s\S]*?)```/)[1];
    const defaults = guide.match(/Use `(Stream\.of[^`]+)`/)[1];
    compileExample(
        t,
        `
        import type { MainDOMSource } from "@cycle/dom";
        import { CropperComponent, Props, Sources } from "cycle-cropper";
        import Stream from "xstream";
        declare const sources: { DOM: MainDOMSource };
        declare const image$: Sources["image$"];
        { ${snippet("Switch crop aspect ratios")} }
        { ${snippet("Export a PNG on demand")} }
        const props$: Sources["props$"] = ${defaults};
    `
    );
});

function compileExample(t, source, declaration = "") {
    const directory = mkdtempSync(resolve("dist/readme-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    mkdirSync(join(directory, "node_modules"));
    symlinkSync(resolve("."), join(directory, "node_modules/cycle-cropper"), "junction");
    writeFileSync(join(directory, "example.ts"), source);
    writeFileSync(join(directory, "cropper-css.d.ts"), declaration);
    execFileSync(
        process.execPath,
        [
            resolve("node_modules/typescript/bin/tsc"),
            "--ignoreConfig",
            "--target",
            "es2015",
            "--module",
            "commonjs",
            "--moduleResolution",
            "bundler",
            "--strict",
            "--exactOptionalPropertyTypes",
            "--noUncheckedIndexedAccess",
            "--noPropertyAccessFromIndexSignature",
            "--noUncheckedSideEffectImports",
            "example.ts",
            "cropper-css.d.ts"
        ],
        { cwd: directory, stdio: "inherit" }
    );
    return join(directory, "example.js");
}
