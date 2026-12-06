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

module.exports = { mountImage, unmountImage };
