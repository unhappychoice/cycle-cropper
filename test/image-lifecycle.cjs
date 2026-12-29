function imageVNode(sinks) {
    let vnode;
    sinks.DOM.addListener({ next: root => (vnode = root.children[0]) });
    return vnode;
}

function mountImage(sinks, element) {
    const vnode = imageVNode(sinks);
    vnode.data.hook.insert({ ...vnode, elm: element });
}

function unmountImage(sinks) {
    const vnode = imageVNode(sinks);
    vnode.data.hook.destroy(vnode);
}

function finishLoading(cropper, width, height) {
    const { Event } = cropper.element.ownerDocument.defaultView;
    cropper.image.dispatchEvent(new Event("load"));
    const { sizingImage } = cropper;
    sizingImage.width = width;
    sizingImage.height = height;
    sizingImage.dispatchEvent(new Event("load"));
    return sizingImage;
}

function startRelativeSwap(cropper) {
    const document = cropper.element.ownerDocument;
    const base = document.createElement("base");
    base.href = "https://example.test/before/";
    document.head.appendChild(base);
    return { base, finish: startSwap(cropper, "photo.png") };
}

function startSwap(cropper, url) {
    cropper.replace(url, true);
    const clone = cropper.image;
    const requestedURL = clone.src;
    return () => {
        Object.defineProperties(clone, {
            complete: { value: true, configurable: true },
            currentSrc: { value: requestedURL, configurable: true },
            naturalWidth: { value: 320, configurable: true }
        });
        clone.dispatchEvent(new clone.ownerDocument.defaultView.Event("load"));
    };
}

function loadWithQueuedDuplicate(cropper, image$) {
    const { base, finish } = startRelativeSwap(cropper);
    image$.shamefullySendNext("photo.png");
    finish();
    return base;
}

module.exports = { mountImage, unmountImage, finishLoading, startSwap, startRelativeSwap, loadWithQueuedDuplicate };
