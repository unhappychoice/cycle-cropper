function findImage(vnode) {
    if (/^img#cropper-image-\d+$/.test(vnode?.sel)) return vnode;
    return vnode?.children?.reduce((image, child) => image ?? findImage(child), undefined);
}

function imageVNode(sinks) {
    let vnode;
    sinks.DOM.addListener({ next: root => (vnode = findImage(root)) });
    if (!vnode) throw new Error("Source image VNode not found");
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

function loadWithQueuedDuplicate(cropper, image$) {
    const document = cropper.element.ownerDocument;
    const base = document.createElement("base");
    base.href = "https://example.test/before/";
    document.head.appendChild(base);
    cropper.replace("photo.png", true);
    const clone = cropper.image;
    Object.defineProperties(clone, {
        complete: { value: true },
        currentSrc: { value: clone.src },
        naturalWidth: { value: 320 }
    });
    image$.shamefullySendNext("photo.png");
    clone.dispatchEvent(new document.defaultView.Event("load"));
    return base;
}

module.exports = { mountImage, unmountImage, finishLoading, loadWithQueuedDuplicate };
