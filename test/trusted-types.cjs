const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createServer } = require("node:http");
const { once } = require("node:events");
const { join } = require("node:path");
const { test } = require("node:test");
const { createCanvas } = require("@napi-rs/canvas");
const { build } = require("esbuild");
const { chromium } = require("playwright");

const html = `<!doctype html>
<link rel="stylesheet" href="/cropper.css">
<div id="app"></div>
<div id="preview" style="width:100px;height:100px;overflow:hidden">Original <button>Preview</button></div>
<script src="/app.js"></script>`;

test("replacement image requests inherit the mounted image referrer policy", { timeout: 30000 }, async t => {
    const jpeg = createCanvas(32, 24).toBuffer("image/jpeg");
    const requests = [];
    const imageOrigin = await listen(t, (request, response) => {
        requests.push({
            url: request.url,
            referrer: request.headers.referer,
            destination: request.headers["sec-fetch-dest"]
        });
        response
            .writeHead(200, {
                "Content-Type": "image/jpeg",
                "Access-Control-Allow-Origin": "*",
                "Cache-Control": "no-store"
            })
            .end(jpeg);
    });
    const { browser, url } = await startBrowser(t, { "Referrer-Policy": "unsafe-url" });
    const appUrl = url + "/cropper";
    for (const checkOrientation of [true, false]) {
        for (const policy of ["no-referrer", undefined]) {
            const page = await browser.newPage();
            await page.goto(appUrl);
            await page.evaluate(
                checkOrientation => window.mountCropper("#preview", false, undefined, { checkOrientation }),
                checkOrientation
            );
            await page.waitForFunction(() => window.cropperTest.readyCount() === 1);
            const path = `/${checkOrientation}-${policy}.jpg`;
            const imageAssignments = [
                "source",
                ...(checkOrientation ? ["preload"] : []),
                "display",
                "sizing",
                "view-box",
                "preview"
            ];
            await page.evaluate(
                ({ url, policy, imageAssignments }) => {
                    const source = document.querySelector("#app img.cropper-hidden");
                    if (policy) source.referrerPolicy = policy;
                    const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src");
                    // Give each assignment its own URL so image caching cannot hide a request.
                    Object.defineProperty(HTMLImageElement.prototype, "src", {
                        ...src,
                        set(value) {
                            if (String(value).startsWith(url)) {
                                const request = new URL(value);
                                request.searchParams.set("assignment", imageAssignments.shift());
                                value = request.href;
                            }
                            src.set.call(this, value);
                        }
                    });
                    window.cropperTest.replaceImage(url, false);
                },
                { url: imageOrigin + path, policy, imageAssignments }
            );
            await page.waitForFunction(() => window.cropperTest.readyCount() === 2);
            await page.waitForFunction(() =>
                [...document.querySelectorAll(".cropper-canvas img, .cropper-view-box img, #preview img")].every(
                    image => image.complete && image.naturalWidth > 0
                )
            );
            const received = requests.filter(request => request.url.startsWith(path));
            const assignmentIds = received
                .filter(request => request.destination === "image")
                .map(request => new URL(request.url, imageOrigin).searchParams.get("assignment"));
            assert.deepEqual([...new Set(assignmentIds)].sort(), imageAssignments.sort());
            assert.equal(received.filter(request => request.destination === "empty").length, Number(checkOrientation));
            received.forEach(({ url, referrer }) => assert.equal(referrer, policy ? undefined : appUrl, url));
            await page.close();
        }
    }
});

async function startBrowser(
    t,
    headers = {
        "Content-Security-Policy": "require-trusted-types-for 'script'; trusted-types 'none'"
    }
) {
    const { outputFiles } = await build({
        entryPoints: [join(__dirname, "fixtures/trusted-types.cjs")],
        bundle: true,
        write: false
    });
    const css = readFileSync(require.resolve("cropperjs/dist/cropper.css"));
    const url = await listen(t, (request, response) => {
        if (request.url === "/app.js") {
            response.writeHead(200, { "Content-Type": "application/javascript" }).end(outputFiles[0].contents);
        } else if (request.url === "/cropper.css") {
            response.writeHead(200, { "Content-Type": "text/css" }).end(css);
        } else {
            response.writeHead(200, { "Content-Type": "text/html", ...headers }).end(html);
        }
    });
    const browser = await chromium.launch();
    t.after(() => browser.close());
    return { browser, url };
}

async function listen(t, handler) {
    const server = createServer(handler);
    server.listen(0, "127.0.0.1");
    t.after(() => server.close());
    await once(server, "listening");
    return `http://127.0.0.1:${server.address().port}`;
}

test("mounts, exports, replaces and restores previews with Trusted Types enforced", { timeout: 30000 }, async t => {
    const { browser, url } = await startBrowser(t);
    for (const [preview, keyboard] of [
        [undefined, false],
        ["#preview", false],
        [undefined, true]
    ]) {
        const page = await browser.newPage();
        if (keyboard) await page.setViewportSize({ width: 176, height: 480 });
        const errors = [];
        page.on("pageerror", error => errors.push(error.message));
        await page.goto(url);
        await page.evaluate(
            ({ preview, keyboard }) => {
                window.violations = [];
                document.addEventListener("securitypolicyviolation", event =>
                    window.violations.push(event.effectiveDirective)
                );
                window.mountCropper(preview, keyboard);
            },
            { preview, keyboard }
        );
        await page.waitForFunction(() => window.cropperTest.readyCount() === 1);
        if (keyboard) await saveWithKeyboard(page);
        else await page.evaluate(() => window.cropperTest.exportPNG());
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
            await verifySameSizeRecovery(page);
            await verifyInlineJpegReplacements(page);
            await verifyFailedExifRequest(page);
        }
        assert.equal(await page.evaluate(() => window.cropperTest.dispose()), true);
        assert.deepEqual(await page.evaluate(() => window.violations), []);
        assert.deepEqual(errors, []);
        await page.close();
    }
});

test("exports replacement pixels after a same-size cross-origin swap", { timeout: 30000 }, async t => {
    const { browser, url } = await startBrowser(t);
    const page = await browser.newPage();
    const remote = "https://images.example.test/green.png";
    const canvas = createCanvas(160, 120);
    const context = canvas.getContext("2d");
    await page.route(url + "/local.png", route =>
        route.fulfill({ contentType: "image/png", body: canvas.toBuffer("image/png") })
    );
    await page.route(remote, route => {
        context.fillStyle = "#00ff00";
        context.fillRect(0, 0, 160, 120);
        return route.fulfill({
            headers: { "Access-Control-Allow-Origin": "*" },
            contentType: "image/png",
            body: canvas.toBuffer("image/png")
        });
    });
    await page.goto(url);
    await page.evaluate(() => window.mountCropper("#preview", false, "#app", { initialImage: "/local.png" }));
    await page.waitForFunction(() => window.cropperTest.readyCount() === 1);
    const before = await page.evaluate(() => {
        window.cropperTest.setCrop({ x: 30, y: 20, width: 60, height: 40, scaleX: -1 });
        return window.cropperTest.crop();
    });
    await page.evaluate(url => window.cropperTest.replaceSameSize(url), remote);
    const images = page.locator(".cropper-canvas img, .cropper-view-box img, #preview img");
    const modes = await images.evaluateAll(async images => {
        await Promise.all(images.map(image => image.decode()));
        return images.map(image => [image.currentSrc, image.crossOrigin]);
    });
    await page.evaluate(() => window.cropperTest.exportPNG());
    await page.waitForFunction(() => window.cropperTest.result());
    const png = await page.evaluate(async () => {
        const result = window.cropperTest.result();
        if (!result.ok) return result;
        const bitmap = await createImageBitmap(result.blob);
        const context = new OffscreenCanvas(1, 1).getContext("2d");
        context.drawImage(bitmap, 0, 0, 1, 1);
        return { type: result.blob.type, pixel: Array.from(context.getImageData(0, 0, 1, 1).data) };
    });
    assert.deepEqual(png, { type: "image/png", pixel: [0, 255, 0, 255] });
    assert.deepEqual(modes, Array(3).fill([remote, "anonymous"]));
    assert.deepEqual(await page.evaluate(() => window.cropperTest.crop()), before);
    assert.equal(await page.evaluate(() => window.cropperTest.readyCount()), 1);
});

for (const direct of [false, true]) {
    test(
        `exports protocol-relative images replaced via ${direct ? "replace()" : "image$"}`,
        { timeout: 30000 },
        async t => {
            const { browser, url } = await startBrowser(t);
            const page = await browser.newPage();
            const canvas = createCanvas(160, 120);
            const context = canvas.getContext("2d");
            context.fillStyle = "red";
            context.fillRect(0, 0, 160, 120);
            const original = canvas.toBuffer("image/png");
            await page.route(`${url}/original.png`, route =>
                route.fulfill({ contentType: "image/png", body: original })
            );
            context.fillStyle = "blue";
            context.fillRect(0, 0, 160, 120);
            await page.route("http://cdn.example.com/photo.png*", route =>
                route.fulfill({
                    headers: { "Access-Control-Allow-Origin": "*" },
                    contentType: "image/png",
                    body: canvas.toBuffer("image/png")
                })
            );
            await page.goto(url);
            await page.evaluate(() => window.mountCropper(undefined, false, "#app", { initialImage: "/original.png" }));
            await page.waitForFunction(() => window.cropperTest.readyCount() === 1);
            await page.evaluate(
                direct => window.cropperTest.replaceImage("//cdn.example.com/photo.png", direct),
                direct
            );
            await page.waitForFunction(() => window.cropperTest.readyCount() === 2);
            await assertBlueExport(page);
        }
    );
}

test("keeps a loaded same-size replacement ready after a base URL change", { timeout: 30000 }, async t => {
    const { browser, url } = await startBrowser(t);
    const page = await browser.newPage({ viewport: { width: 176, height: 480 } });
    await page.route("**/editor/one/photo.png", route =>
        route.fulfill({ contentType: "image/png", body: createCanvas(160, 120).toBuffer("image/png") })
    );
    await page.goto(`${url}/editor/one/`);
    await page.evaluate(() => window.mountCropper(undefined, true));
    await page.waitForFunction(() => window.cropperTest.readyCount() === 1);
    const sources = await page.locator(".cropper-canvas img").evaluate(async image => {
        window.cropperTest.replaceSameSize("photo.png");
        await new Promise(resolve => image.addEventListener("load", resolve, { once: true }));
        const base = document.createElement("base");
        base.href = "/editor/two/";
        document.head.append(base);
        return [image.currentSrc, image.src];
    });
    assert.deepEqual(sources, [`${url}/editor/one/photo.png`, `${url}/editor/two/photo.png`]);
    await saveWithKeyboard(page);
    assert.equal(await page.evaluate(() => window.cropperTest.result().blob.type), "image/png");
});

test("restores the loaded shared preview after a base URL change", { timeout: 30000 }, async t => {
    const { browser, url } = await startBrowser(t);
    const page = await browser.newPage();
    const photo = createCanvas(160, 120);
    const context = photo.getContext("2d");
    context.fillStyle = "blue";
    context.fillRect(0, 0, 160, 120);
    const requests = [];
    await page.route("**/photo.png", route => {
        requests.push(route.request().url());
        return route.fulfill({ contentType: "image/png", body: photo.toBuffer("image/png") });
    });
    await page.goto(`${url}/editor/one/`);
    await page.evaluate(() => {
        const shared = document.createElement("div");
        shared.id = "shared";
        shared.style.cssText = "width:100px;height:100px";
        const second = document.createElement("div");
        second.id = "second";
        document.body.append(shared, second);
        window.mountCropper(shared);
        window.first = window.cropperTest;
    });
    await page.waitForFunction(() => window.first.readyCount() === 1);
    await page.locator(".cropper-canvas img").evaluate(async image => {
        window.first.replaceSameSize("photo.png");
        await new Promise(resolve => image.addEventListener("load", resolve, { once: true }));
        window.mountCropper("#shared", false, "#second");
    });
    await page.waitForFunction(() => window.cropperTest.readyCount() === 1);
    assert.match(await page.locator("#shared img").getAttribute("src"), /^data:image\/svg/);
    const sources = await page.evaluate(async () => {
        const base = document.createElement("base");
        base.href = "/editor/two/";
        document.head.append(base);
        window.cropperTest.dispose();
        window.cropperTest = window.first;
        const preview = document.querySelector("#shared img");
        await preview.decode();
        return [document.querySelector("#app .cropper-canvas img").currentSrc, preview.currentSrc];
    });
    const expected = `${url}/editor/one/photo.png`;
    assert.deepEqual(sources, [expected, expected]);
    assert.deepEqual([...new Set(requests)], [expected]);
    await assertBlueExport(page);
});

for (const source of ["image$", "crop listener"]) {
    test(`blocks PNG capture while a replacement from ${source} is queued`, { timeout: 30000 }, async t => {
        const { browser, url } = await startBrowser(t);
        const page = await browser.newPage();
        await page.goto(url);
        await page.evaluate(() => window.mountCropper());
        await page.waitForFunction(() => window.cropperTest.readyCount() === 1);
        const captures = await page.evaluate(source => {
            const { cropperTest } = window;
            const prototype = CanvasRenderingContext2D.prototype;
            const drawImage = prototype.drawImage;
            let count = 0;
            prototype.drawImage = function (...args) {
                count++;
                return drawImage.apply(this, args);
            };
            if (source === "image$") {
                cropperTest.replace();
                cropperTest.exportPNG();
            } else {
                cropperTest.replaceOnCrop();
            }
            prototype.drawImage = drawImage;
            return count;
        }, source);
        await page.waitForFunction(() => window.cropperTest.result());
        assert.deepEqual(await page.evaluate(() => window.cropperTest.result()), { ok: false, reason: "not-ready" });
        assert.equal(captures, 0);

        await page.waitForFunction(() => window.cropperTest.readyCount() === 2);
        await assertBlueExport(page);
        await page.evaluate(() => {
            window.cropperTest.restoreOriginal();
            window.cropperTest.replace();
        });
        await assertBlueExport(page);
        assert.equal(await page.evaluate(() => window.cropperTest.readyCount()), 2);
    });
}

async function assertBlueExport(page) {
    await page.evaluate(() => window.cropperTest.exportPNG());
    await page.waitForFunction(() => window.cropperTest.result());
    const png = await page.evaluate(async () => {
        const result = window.cropperTest.result();
        if (!result.ok) return result;
        const bitmap = await createImageBitmap(result.blob);
        const context = document.createElement("canvas").getContext("2d");
        context.drawImage(bitmap, 0, 0);
        bitmap.close();
        return { type: result.blob.type, pixel: Array.from(context.getImageData(0, 0, 1, 1).data) };
    });
    assert.deepEqual(png, { type: "image/png", pixel: [0, 0, 255, 255] });
}

test("keyboard cropping follows focus inside a shadow root", { timeout: 30000 }, async t => {
    const { browser, url } = await startBrowser(t);
    const page = await browser.newPage({ viewport: { width: 176, height: 480 } });
    await page.goto(url);
    await page.evaluate(async () => {
        const root = document.querySelector("#app").attachShadow({ mode: "open" });
        const stylesheet = document.querySelector("link").cloneNode();
        const loaded = new Promise(resolve => stylesheet.addEventListener("load", resolve));
        const container = document.createElement("div");
        root.append(stylesheet, container);
        await loaded;
        window.mountCropper(undefined, true, container);
    });
    await page.waitForFunction(() => window.cropperTest.readyCount() === 1);
    const control = page.locator(".cropper-keyboard-control");
    const crop = () => page.evaluate(() => window.cropperTest.crop());
    await page.locator(".save").focus();
    await control.dispatchEvent("keydown", { key: "Enter" });
    assert.equal((await crop()).width, 0);

    await control.focus();
    await page.keyboard.press("Enter");
    const initial = await crop();
    assert.ok(initial.width > 0);
    await page.keyboard.press("ArrowRight");
    const moved = await crop();
    assert.ok(moved.x > initial.x);
    assert.equal(moved.width, initial.width);
    await page.keyboard.press("Shift+ArrowLeft");
    assert.ok((await crop()).width < moved.width);
});

test(
    "resizes an auto-height wrapper when a media query changes the source image height",
    { timeout: 30000 },
    async t => {
        const { browser, url } = await startBrowser(t);
        const page = await browser.newPage({ viewport: { width: 600, height: 480 } });
        await page.goto(url);
        await page.addStyleTag({
            content: `
            #app .cropper-container:has(> img) { width: 320px; }
            #app .cropper-container > img { display: block; width: 320px; height: 200px; }
            @media (min-width: 800px) {
                #app .cropper-container > img { height: 300px; }
            }
        `
        });
        const generated = page.locator(".cropper-container .cropper-container");
        const dimensions = () => generated.evaluate(element => [element.offsetWidth, element.offsetHeight]);
        await page.evaluate(() => window.mountCropper());
        await page.waitForFunction(() => window.cropperTest.readyCount() === 1);
        assert.deepEqual(await dimensions(), [320, 200]);

        await page.evaluate(() => {
            window.cropperTest.trackRenders();
            window.resized = new Promise(resolve => window.addEventListener("resize", resolve, { once: true }));
        });
        await page.setViewportSize({ width: 900, height: 480 });
        await page.evaluate(async () => {
            await window.resized;
        });
        assert.deepEqual(await dimensions(), [320, 300]);
        assert.equal(await page.evaluate(() => window.cropperTest.renderCount()), 1);

        const renderCount = await page.evaluate(() => {
            window.dispatchEvent(new Event("resize"));
            window.dispatchEvent(new Event("resize"));
            return window.cropperTest.renderCount();
        });
        assert.equal(renderCount, 1);
    }
);

async function verifyFailedExifRequest(page) {
    const path = "/photo.jpg";
    const original = createCanvas(160, 120).toBuffer("image/jpeg");
    const placeholder = createCanvas(32, 24).toBuffer("image/jpeg");
    const exif = Buffer.from("ffe100224578696600004d4d002a00000008000101120003000000010006000000000000", "hex");
    const oriented = Buffer.concat([placeholder.subarray(0, 2), exif, placeholder.subarray(2)]);
    await page.route(`**${path}`, route => {
        const metadata = route.request().resourceType() === "fetch";
        return route.fulfill({
            status: metadata ? 403 : 200,
            contentType: "image/jpeg",
            body: metadata ? oriented : original
        });
    });
    const readyCount = await page.evaluate(() => window.cropperTest.readyCount());
    const metadataResponse = page.waitForResponse(
        response => response.url().endsWith(path) && response.status() === 403
    );
    await page.evaluate(url => window.cropperTest.replaceImage(url, false), path);
    await metadataResponse;
    await page.waitForFunction(count => window.cropperTest.readyCount() === count, readyCount + 1);
    const image = page.locator("#preview img");
    assert.equal(await image.getAttribute("src"), new URL(path, page.url()).href);
}

async function verifySameSizeRecovery(page) {
    const path = "/retry.svg";
    let available = false;
    await page.route(`**${path}`, route =>
        route.fulfill({
            status: available ? 200 : 503,
            contentType: "image/svg+xml",
            body: available ? '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120"/>' : ""
        })
    );
    await page.evaluate(url => window.cropperTest.replaceSameSize(url), path);
    await page.waitForFunction(() => window.cropperTest.errorCount() > 0);
    await page.evaluate(() => window.cropperTest.exportPNG());
    await page.waitForFunction(() => window.cropperTest.result());
    assert.deepEqual(await page.evaluate(() => window.cropperTest.result()), { ok: false, reason: "not-ready" });

    available = true;
    await page.evaluate(url => window.cropperTest.retry(url), path);
    await page.waitForFunction(() => window.cropperTest.readyCount() === 3);
    await page.evaluate(() => window.cropperTest.exportPNG());
    await page.waitForFunction(() => window.cropperTest.result());
    assert.equal(await page.evaluate(() => window.cropperTest.result().blob?.type), "image/png");
    assert.equal(await page.evaluate(() => window.cropperTest.errorCount()), 1);
}

async function saveWithKeyboard(page) {
    const crop = () => page.evaluate(() => window.cropperTest.crop());
    assert.equal((await crop()).width, 0);
    await page.keyboard.press("Tab");
    assert.equal(await page.locator(":focus").getAttribute("aria-label"), "Crop selection");
    await page.keyboard.press("Enter");
    const initial = await crop();
    await page.keyboard.press("Shift+ArrowLeft");
    await page.keyboard.press("ArrowRight");
    const adjusted = await crop();
    assert.ok(adjusted.width < initial.width);
    assert.equal(adjusted.width, adjusted.height);
    assert.ok(adjusted.x > initial.x);
    await page.keyboard.press("Tab");
    assert.equal(await page.locator(":focus").textContent(), "Save");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => window.cropperTest.result());
    const size = await page.evaluate(async () => {
        const { blob } = window.cropperTest.result();
        const image = await createImageBitmap(blob);
        const size = [image.width, image.height];
        image.close();
        return size;
    });
    assert.deepEqual(size, [adjusted.width, adjusted.height]);
}

async function verifyInlineJpegReplacements(page) {
    await page.evaluate(() => {
        const canvas = document.createElement("canvas");
        canvas.width = 32;
        canvas.height = 24;
        const jpeg = atob(canvas.toDataURL("image/jpeg").split(",")[1]);
        // Insert an EXIF APP1 segment with orientation 6 after the JPEG SOI marker.
        const exif =
            "\xff\xe1\x00\x22Exif\x00\x00MM\x00*\x00\x00\x00\x08" +
            "\x00\x01\x01\x12\x00\x03\x00\x00\x00\x01\x00\x06\x00\x00\x00\x00\x00\x00";
        // Pad with valid JPEG comment segments while keeping the decoded dimensions small.
        const padding = ("\xff\xfe\xff\xff" + "A".repeat(65533)).repeat(49);
        const inlineJpeg = extra => "DATA:image/jpeg;base64," + btoa(jpeg.slice(0, 2) + exif + extra + jpeg.slice(2));
        const oversized = inlineJpeg(padding);
        const rotated = inlineJpeg("");
        const [target, method] = Uint8Array.fromBase64 ? [Uint8Array, "fromBase64"] : [window, "atob"];
        const decode = target[method];
        window.jpegDecodes = 0;
        target[method] = payload => {
            window.jpegDecodes++;
            return decode(payload);
        };
        window.replaceJpeg = (large, direct) => window.cropperTest.replaceImage(large ? oversized : rotated, direct);
    });

    let readyCount = await page.evaluate(() => window.cropperTest.readyCount());
    let decodes = 0;
    for (const direct of [false, true]) {
        for (const large of [true, false]) {
            await page.evaluate(
                ({ large, direct }) => {
                    window.replaceJpeg(large, direct);
                },
                { large, direct }
            );
            await page.waitForFunction(count => window.cropperTest.readyCount() === count, ++readyCount);
            const expected = { rotate: large ? 0 : 90, decodes: large ? decodes : ++decodes };
            assert.deepEqual(
                await page.evaluate(() => ({ rotate: window.cropperTest.crop().rotate, decodes: window.jpegDecodes })),
                expected
            );
        }
    }
}

test("global image sizing preserves crop pixels and the original image budget", { timeout: 30000 }, async t => {
    const { browser, url } = await startBrowser(t);
    const page = await browser.newPage();
    await page.goto(url);
    await page.addStyleTag({ content: "body > img { width: 400px !important; height: auto !important; }" });
    await page.evaluate(() => window.mountCropper());
    await page.waitForFunction(() => window.cropperTest.readyCount() === 1);

    const exportImage = async (canvas, type, count) => {
        await page.evaluate(src => window.cropperTest.replaceImage(src, false), canvas.toDataURL(type));
        await page.waitForFunction(count => window.cropperTest.readyCount() === count, count);
        await page.evaluate(() => window.cropperTest.exportPNG());
        await page.waitForFunction(() => window.cropperTest.result());
        assert.equal(await page.locator("body > img").count(), 0);
    };

    const source = createCanvas(800, 600);
    const context = source.getContext("2d");
    context.fillStyle = "red";
    context.fillRect(0, 0, 400, 600);
    context.fillStyle = "blue";
    context.fillRect(400, 0, 400, 600);
    await exportImage(source, "image/png", 2);
    const geometry = await page.evaluate(() => {
        const { naturalWidth, naturalHeight } = window.cropperTest.imageData();
        return [naturalWidth, naturalHeight];
    });
    assert.deepEqual(geometry, [800, 600]);
    const pixels = await page.evaluate(async () => {
        const image = await createImageBitmap(window.cropperTest.result().blob);
        const context = document.createElement("canvas").getContext("2d");
        context.drawImage(image, 0, 0, 2, 1);
        image.close();
        return Array.from(context.getImageData(0, 0, 2, 1).data);
    });
    assert.deepEqual(pixels, [255, 0, 0, 255, 0, 0, 255, 255]);

    await exportImage(createCanvas(4000, 3000), "image/jpeg", 3);
    assert.deepEqual(await page.evaluate(() => window.cropperTest.result()), {
        ok: false,
        reason: "pixel-budget-exceeded"
    });
});
