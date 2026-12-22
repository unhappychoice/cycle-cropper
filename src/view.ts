import { div, img, p, VNode } from "@cycle/dom";
import Stream, { Subscription } from "xstream";
import { cropperRoots } from "./cropper-preview";
import type { State } from "./model";
import type { CropperOptions } from "./options";

export const view = (
    imageSelector: string,
    onImageElement: (element: HTMLImageElement | undefined) => void,
    keyboard?: { handleCropKey: (event: KeyboardEvent) => void; state$: Stream<State> }
): Stream<VNode> => {
    const image = div(".cropper-container", { key: imageSelector }, [
        img(imageSelector, {
            hook: {
                insert: (vnode: VNode) => onImageElement(vnode.elm as HTMLImageElement),
                destroy: () => onImageElement(undefined)
            }
        })
    ]);
    if (!keyboard) return Stream.of(image);

    const instructionsId = `${imageSelector.slice(1)}-keyboard-instructions`;
    const handleKey = (event: KeyboardEvent) => {
        const control = event.currentTarget as HTMLElement;
        const root = control.getRootNode();
        if (event.target === control && "activeElement" in root && root.activeElement === control)
            keyboard.handleCropKey(event);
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
                [instructions(instructionsId, keyboard.state$)]
            ),
            image
        ])
    );
};

const instructions = (id: string, state$: Stream<State>): VNode => {
    let subscription: Subscription;
    return p(`#${id}`, {
        hook: {
            insert: ({ elm }: VNode) => {
                subscription = state$.subscribe({
                    next: ({ cropper }) => ((elm as HTMLElement).textContent = instructionText(cropper?.options))
                });
            },
            destroy: () => subscription.unsubscribe()
        }
    });
};

const instructionText = (options?: CropperOptions): string =>
    [
        "Press Enter to create a selection.",
        options?.cropBoxMovable && "Use arrow keys to move it.",
        options?.cropBoxResizable && "Hold Shift and press Right or Down to enlarge it, or Left or Up to shrink it."
    ]
        .filter(Boolean)
        .join(" ");
