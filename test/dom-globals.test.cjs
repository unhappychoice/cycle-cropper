const assert = require("node:assert/strict");
const { test } = require("node:test");
const { JSDOM } = require("jsdom");
const { installDOMGlobals } = require("./dom-globals.cjs");

const names = ["window", "document", "MutationObserver", "CustomEvent"];

test("restores DOM global descriptors and removes originally absent properties", async t => {
    const original = Object.getOwnPropertyDescriptors(globalThis);
    t.after(() => {
        names.forEach(name => {
            if (original[name]) Object.defineProperty(globalThis, name, original[name]);
            else delete globalThis[name];
        });
    });

    for (const existing of [true, false]) {
        names.forEach(name => {
            delete globalThis[name];
            if (existing) Object.defineProperty(globalThis, name, { configurable: true, get: () => name });
        });
        const before = names.map(name => Object.getOwnPropertyDescriptor(globalThis, name));
        const { window } = new JSDOM();
        const close = t.mock.method(window, "close");
        await t.test(existing ? "replaces existing getters" : "adds missing globals", context => {
            installDOMGlobals(context, window, "MutationObserver", "CustomEvent");
            names.forEach(name => assert.equal(globalThis[name], window[name]));
        });
        assert.deepEqual(
            names.map(name => Object.getOwnPropertyDescriptor(globalThis, name)),
            before
        );
        assert.equal(close.mock.callCount(), 1);
    }
});
