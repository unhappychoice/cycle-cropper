const assert = require("node:assert/strict");
const { test } = require("node:test");
const { setImmediate } = require("node:timers/promises");
const { JSDOM } = require("jsdom");
const { installDOMGlobals } = require("./dom-globals.cjs");
const { default: Stream } = require("xstream");
const { finishLoading, loadWithQueuedDuplicate } = require("./image-lifecycle.cjs");

test("keyboard crops are scoped to the focused, ready instance and use Cropper.js limits", async t => {
    const { window } = new JSDOM('<div id="app"></div>', { url: "https://example.test/", pretendToBeVisual: true });
    const { document } = window;
    installDOMGlobals(t, window, "MutationObserver", "CustomEvent");
    if (document.readyState !== "complete") await new Promise(resolve => window.addEventListener("load", resolve));

    const { div, makeDOMDriver } = require("@cycle/dom");
    const { run } = require("@cycle/run");
    const { CropperComponent } = require("..");
    const image$ = Stream.never();
    const ratio$ = Stream.never();
    const previewError = t.mock.fn();
    const showThird$ = Stream.never().startWith(true);
    const thirdProps$ = Stream.never().startWith({ cropBoxResizable: false });
    const croppers = [];
    let disposeThird;
    const crops = [];
    let onCrop;
    const dispose = run(
        ({ DOM }) => {
            const components = [
                {
                    keyboard: true,
                    aspectRatio: 2,
                    minCropBoxWidth: 60,
                    cropBoxMoveMode: "dragStart",
                    minContainerWidth: 320,
                    minContainerHeight: 240
                },
                { keyboard: true, cropBoxMovable: false, cropBoxResizable: false },
                { keyboard: true },
                { preview: ".cropper-keyboard-control", error: previewError }
            ].map(({ keyboard, ...props }, index) => {
                const sinks = CropperComponent({
                    DOM,
                    keyboard,
                    image$: index === 0 ? image$.startWith("/first.png") : Stream.of("/other.png"),
                    aspectRatio$: index === 0 ? ratio$ : undefined,
                    props$: index === 2 ? thirdProps$ : Stream.of({ autoCrop: false, viewMode: 1, ...props })
                });
                sinks.cropper$.addListener({ next: cropper => (croppers[index] = cropper) });
                if (index === 0)
                    sinks.crop$.addListener({
                        next: event => {
                            crops.push(event);
                            onCrop?.();
                        }
                    });
                if (index === 2) disposeThird = sinks.dispose;
                t.after(sinks.dispose);
                return sinks.DOM;
            });
            return {
                DOM: Stream.combine(showThird$, ...components).map(([show, first, second, third, last]) =>
                    div(show ? [first, second, third, last] : [first, second, last])
                )
            };
        },
        { DOM: makeDOMDriver("#app") }
    );
    t.after(dispose);
    await setImmediate();

    const controls = document.querySelectorAll(".cropper-keyboard-control");
    assert.equal(controls.length, 3);
    const [first, second, third] = controls;
    const [cropper, locked] = croppers;
    const key = (control, key, modifiers) =>
        !control.dispatchEvent(
            new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...modifiers })
        );
    const create = () => key(first, "Enter");
    controls.forEach(control => {
        assert.equal(control.tabIndex, 0);
        assert.equal(control.getAttribute("aria-label"), "Crop selection");
    });
    const enter = "Press Enter to create a selection.";
    const move = "Use arrow keys to move it.";
    const resize = "Hold Shift and press Right or Down to enlarge it, or Left or Up to shrink it.";
    const assertInstructions = (control, ...steps) => {
        const description = document.getElementById(control.getAttribute("aria-describedby"));
        assert.equal(description, control.querySelector("p"));
        assert.equal(control.textContent, steps.join(" "));
        assert.equal(description.textContent, control.textContent);
    };
    assertInstructions(first, enter, move, resize);
    assertInstructions(second, enter);
    assertInstructions(third, enter, move);
    assert.notEqual(first.getAttribute("aria-describedby"), second.getAttribute("aria-describedby"));
    first.focus();
    assert.equal(create(), false);
    croppers.forEach(cropper => finishLoading(cropper, 320, 240));
    await t.test("rejects sibling previews targeting keyboard controls and preserves their descriptions", () => {
        assert.equal(previewError.mock.callCount(), 1);
        assert.equal(
            previewError.mock.calls[0].arguments[0].detail.message,
            "A preview target cannot overlap another mounted cropper."
        );
        assertInstructions(first, enter, move, resize);
        assertInstructions(second, enter);
        assertInstructions(third, enter, move);
    });
    assert.equal(key(second, "Enter"), false);
    assert.deepEqual(locked.getCropBoxData(), {});
    assert.equal(key(first, "ArrowRight"), false);
    assert.equal(key(first, "Enter", { shiftKey: true }), false);
    assert.equal(create(), true);
    assert.equal(key(first, "Tab"), false);
    assert.equal(key(first, "ArrowRight", { ctrlKey: true }), false);

    const preview = t.mock.method(cropper, "preview");
    const assertStep = (arrow, modifiers, changed) => {
        const box = cropper.getCropBoxData();
        const cropCount = crops.length;
        const previewCount = preview.mock.callCount();
        assert.equal(key(first, arrow, modifiers), true);
        assert.equal(crops.length - cropCount, Number(changed));
        assert.equal(preview.mock.callCount() - previewCount, Number(changed));
        if (changed) assert.notDeepEqual(cropper.getCropBoxData(), box);
        else assert.deepEqual(cropper.getCropBoxData(), box);
    };
    const shift = { shiftKey: true };
    const repeat = { repeat: true };
    const shiftRepeat = { ...shift, ...repeat };
    const initial = cropper.getCropBoxData();
    assertStep("ArrowRight", undefined, true);
    assert.equal(cropper.getCropBoxData().left, initial.left + 10);
    for (const arrow of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]) {
        for (let step = 0; step < 40; step++) key(first, arrow);
        assertStep(arrow, repeat, false);
    }
    assertStep("ArrowUp", shift, true);
    for (let step = 0; step < 20; step++) key(first, "ArrowUp", { shiftKey: true });
    const shrunk = cropper.getCropBoxData();
    assert.equal(shrunk.width, 60);
    assert.equal(shrunk.height, 30);
    assertStep("ArrowUp", shiftRepeat, false);
    assertStep("ArrowLeft", shiftRepeat, false);
    assertStep("ArrowRight", shift, true);
    for (let step = 0; step < 40; step++) key(first, "ArrowRight", { shiftKey: true });
    const expanded = cropper.getCropBoxData();
    assert.equal(expanded.width / expanded.height, 2);
    const canvas = cropper.getCanvasData();
    assert.ok(expanded.left + expanded.width <= canvas.left + canvas.width);
    assert.ok(expanded.top + expanded.height <= canvas.top + canvas.height);
    assertStep("ArrowRight", shiftRepeat, false);
    assertStep("ArrowDown", shiftRepeat, false);

    ratio$.shamefullySendNext(NaN);
    const free = cropper.getCropBoxData();
    assertStep("ArrowLeft", shift, true);
    assert.equal(cropper.getCropBoxData().width, free.width - 10);
    assert.equal(cropper.getCropBoxData().height, free.height);

    for (const [operation, modifiers, left, width] of [
        ["movement", {}, 40, 100],
        ["resizing", shift, 30, 110]
    ]) {
        await t.test(`preserves keyboard ${operation} through a dragStart face drag and release`, () => {
            cropper.setCropBoxData({ left: 20, top: 10, width: 100, height: 80 });
            const pointer = (target, type, clientX, clientY) =>
                target.dispatchEvent(new window.PointerEvent(type, { bubbles: true, pointerId: 1, clientX, clientY }));

            pointer(cropper.face, "pointerdown", 50, 50);
            pointer(document, "pointermove", 55, 53);
            assert.equal(key(first, "ArrowRight", modifiers), true);
            assert.deepEqual(cropper.getCropBoxData(), { left: left - 5, top: 13, width, height: 80 });
            pointer(document, "pointermove", 60, 56);
            const expected = { left, top: 16, width, height: 80 };
            assert.deepEqual(cropper.getCropBoxData(), expected);
            pointer(document, "pointerup", 60, 56);
            assert.deepEqual(cropper.getCropBoxData(), expected);
            const { x, y, width: w, height } = crops.at(-1).detail;
            assert.deepEqual({ x, y, width: w, height }, { x: left, y: 16, width, height: 80 });
        });
    }

    cropper.disable();
    assert.equal(key(first, "ArrowLeft"), false);
    cropper.enable();
    const base = loadWithQueuedDuplicate(cropper, image$);
    assert.equal(key(first, "ArrowLeft"), false);
    await Promise.resolve();
    base.href = "https://example.test/after/";
    assertStep("ArrowLeft", undefined, true);
    base.remove();

    image$.shamefullySendNext("/replacement.png");
    await Promise.resolve();
    assert.equal(create(), false);
    finishLoading(cropper, 320, 240);
    assert.equal(document.activeElement, first);
    assert.deepEqual(cropper.getCropBoxData(), {});
    assert.equal(create(), true);

    const replaceOnCrop = t.mock.fn(() => {
        onCrop = undefined;
        assert.equal(cropper.replace("/keyboard-replacement.png"), cropper);
        assert.equal(cropper.element.getAttribute("src"), "/replacement.png");
    });
    onCrop = replaceOnCrop;
    assert.equal(key(first, "ArrowRight"), true);
    assert.equal(replaceOnCrop.mock.callCount(), 1);
    assert.equal(cropper.element.getAttribute("src"), "/replacement.png");
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(cropper.element.getAttribute("src"), "/keyboard-replacement.png");
    assert.equal(create(), false);

    second.focus();
    assert.equal(key(second, "Enter"), true);
    const box = locked.getCropBoxData();
    assert.equal(key(second, "ArrowLeft"), false);
    assert.equal(key(second, "ArrowDown", { shiftKey: true }), false);
    assert.deepEqual(locked.getCropBoxData(), box);

    third.focus();
    assert.equal(key(third, "ArrowLeft"), true);
    assert.equal(key(third, "ArrowDown", shift), false);
    thirdProps$.shamefullySendNext({ cropBoxMovable: false });
    assertInstructions(third, enter, move);
    const { overlapsCropper } = require("../dist/cropper-preview");
    showThird$.shamefullySendNext(false);
    await setImmediate();
    assert.equal(overlapsCropper(third), false);
    showThird$.shamefullySendNext(true);
    await setImmediate();
    const remounted = document.querySelectorAll(".cropper-keyboard-control")[2];
    assert.notEqual(remounted, third);
    assertInstructions(remounted, enter, resize);
    finishLoading(croppers[2], 320, 240);
    remounted.focus();
    assert.equal(key(remounted, "ArrowLeft"), false);
    assert.equal(key(remounted, "ArrowDown", shift), true);

    await t.test("disposal releases the mounted control and keeps later insertions inactive", async () => {
        const remove = t.mock.method(remounted, "removeEventListener");
        assert.equal(overlapsCropper(remounted), true);
        disposeThird();
        assert.equal(remounted.isConnected, true);
        assert.equal(overlapsCropper(remounted), false);
        assert.equal(overlapsCropper(first), true);
        assert.equal(overlapsCropper(second), true);
        assertInstructions(remounted, enter, resize);
        const removals = () => remove.mock.calls.filter(call => call.arguments[0] === "keydown").length;
        assert.equal(removals(), 1);

        showThird$.shamefullySendNext(false);
        await setImmediate();
        assert.equal(removals(), 1);
        showThird$.shamefullySendNext(true);
        await setImmediate();
        const inactive = document.querySelectorAll(".cropper-keyboard-control")[2];
        assert.notEqual(inactive, remounted);
        assert.equal(overlapsCropper(inactive), false);
        assert.equal(inactive.textContent, "");
    });

    second.focus();
    locked.destroy();
    assert.equal(document.activeElement, second);
    assert.equal(key(second, "Enter"), false);
});

test("disposing before first insertion leaves the keyboard control available for previews", async t => {
    const { window } = new JSDOM('<div id="app"></div>', { url: "https://example.test/", pretendToBeVisual: true });
    installDOMGlobals(t, window, "MutationObserver", "CustomEvent");
    if (window.document.readyState !== "complete")
        await new Promise(resolve => window.addEventListener("load", resolve));

    const { div, makeDOMDriver } = require("@cycle/dom");
    const { run } = require("@cycle/run");
    const { CropperComponent } = require("..");
    const add = t.mock.method(window.HTMLElement.prototype, "addEventListener");
    let cropper;
    const stop = run(
        ({ DOM }) => {
            const image$ = Stream.of("/image.png");
            const inactive = CropperComponent({ DOM, image$, keyboard: true, props$: Stream.of({}) });
            inactive.dispose();
            const live = CropperComponent({ DOM, image$, props$: Stream.of({ preview: ".cropper-keyboard-control" }) });
            live.cropper$.addListener({ next: value => (cropper = value) });
            t.after(live.dispose);
            return { DOM: Stream.combine(inactive.DOM, live.DOM).map(nodes => div(nodes)) };
        },
        { DOM: makeDOMDriver("#app") }
    );
    t.after(stop);
    await setImmediate();

    const control = window.document.querySelector(".cropper-keyboard-control");
    assert.equal(control.textContent, "");
    assert.equal(
        add.mock.calls.some(call => call.this === control && call.arguments[0] === "keydown"),
        false
    );
    finishLoading(cropper, 320, 240);
    assert.ok(control.querySelector("img"));
});

for (const input of ["image$", "props$"]) {
    test(`keyboard and ratio commands wait for a remount after an error from ${input}`, async t => {
        const { window } = new JSDOM('<div tabindex="0"><p></p></div>', { pretendToBeVisual: true });
        installDOMGlobals(t, window, "CustomEvent");
        const { document } = window;
        const { CropperComponent } = require("..");
        const inputs = { image$: Stream.never(), props$: Stream.never() };
        const aspectRatio$ = Stream.never();
        const sinks = CropperComponent({ DOM: {}, ...inputs, aspectRatio$, keyboard: true });
        t.after(sinks.dispose);
        const control = document.querySelector("div");
        let imageHook;
        sinks.DOM.addListener({
            next: ({ children: [keyboard, container] }) => {
                keyboard.data.hook.insert({ elm: control });
                imageHook = container.children[0].data.hook;
            }
        });
        const mount = url => {
            const element = document.createElement("img");
            document.body.append(element);
            sinks.cropper$.addListener({ error() {} });
            inputs.props$.shamefullySendNext({ autoCrop: false, aspectRatio: 2 });
            inputs.image$.shamefullySendNext(url);
            imageHook.insert({ elm: element });
            finishLoading(element.cropper, 320, 240);
            return element.cropper;
        };
        const pressEnter = () =>
            !control.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", cancelable: true }));

        const first = mount("first.png");
        const crop = t.mock.method(first, "crop");
        const destroy = t.mock.method(first, "destroy");
        control.focus();
        inputs[input].shamefullySendError(new Error("Input failed"));
        await setImmediate();
        aspectRatio$.shamefullySendNext(3);
        assert.equal(document.activeElement, control);
        assert.equal(pressEnter(), false);
        assert.equal(crop.mock.callCount(), 0);
        assert.equal(first.options.aspectRatio, 2);
        assert.equal(destroy.mock.callCount(), 0);

        const second = mount("second.png");
        assert.equal(destroy.mock.callCount(), 1);
        assert.equal(second.options.aspectRatio, 3);
        assert.equal(pressEnter(), true);
        assert.equal(second.cropped, true);
    });
}
