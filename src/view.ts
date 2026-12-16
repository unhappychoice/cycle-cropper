import { div, img, p, VNode } from "@cycle/dom";
import Stream from "xstream";
import { cropperRoots } from "./cropper-preview";

export const view = (
    imageSelector: string,
    onImageElement: (element: HTMLImageElement | undefined) => void,
    onCropKey?: (event: KeyboardEvent) => void
): Stream<VNode> => {
    const image = div(".cropper-container", { key: imageSelector }, [
        img(imageSelector, {
            hook: {
                insert: (vnode: VNode) => onImageElement(vnode.elm as HTMLImageElement),
                destroy: () => onImageElement(undefined)
            }
        })
    ]);
    if (!onCropKey) return Stream.of(image);

    const instructionsId = `${imageSelector.slice(1)}-keyboard-instructions`;
    const handleKey = (event: KeyboardEvent) => {
        const control = event.currentTarget as HTMLElement;
        const root = control.getRootNode();
        if (event.target === control && "activeElement" in root && root.activeElement === control) onCropKey(event);
    };
    return Stream.of(
        div(".cropper-with-keyboard", { key: imageSelector }, [
            div(
                ".cropper-keyboard-control",
                {
                    attrs: {
                        tabindex: 0,
                        role: "group",
                        "aria-label": "Crop selection",
                        "aria-describedby": instructionsId
                    },
                    hook: {
                        insert: (vnode: VNode) => {
                            const control = vnode.elm as HTMLElement;
                            cropperRoots.add(control);
                            control.addEventListener("keydown", handleKey);
                        },
                        destroy: (vnode: VNode) => {
                            const control = vnode.elm as HTMLElement;
                            cropperRoots.delete(control);
                            control.removeEventListener("keydown", handleKey);
                        }
                    }
                },
                [
                    p(
                        `#${instructionsId}`,
                        "Press Enter to create a selection. Use arrow keys to move it. Hold Shift and press Right or Down to enlarge it, or Left or Up to shrink it."
                    )
                ]
            ),
            image
        ])
    );
};
