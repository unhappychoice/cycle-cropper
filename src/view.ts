import { div, img, VNode } from "@cycle/dom";
import Stream from "xstream";

export const view = (
    imageSelector: string,
    onImageElement: (element: HTMLImageElement | undefined) => void
): Stream<VNode> =>
    Stream.of(
        div(".cropper-container", { key: imageSelector }, [
            img(imageSelector, {
                hook: {
                    insert: (vnode: VNode) => onImageElement(vnode.elm as HTMLImageElement),
                    destroy: () => onImageElement(undefined)
                }
            })
        ])
    );
