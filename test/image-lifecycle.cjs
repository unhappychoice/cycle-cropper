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
}

module.exports = { mountImage, unmountImage, finishLoading };
