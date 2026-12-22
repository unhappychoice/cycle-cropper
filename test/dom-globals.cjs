function installDOMGlobals(t, window, ...additionalNames) {
    const names = ["window", "document", ...additionalNames];
    const previous = names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
    t.after(() => {
        previous.forEach(([name, descriptor]) => {
            if (descriptor) Object.defineProperty(globalThis, name, descriptor);
            else delete globalThis[name];
        });
        window.close();
    });

    names.forEach(name => {
        Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: window[name] });
    });
}

module.exports = { installDOMGlobals };
