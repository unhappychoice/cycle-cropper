import { div, img, p, VNode } from "@cycle/dom";
import Stream from "xstream";
import { cropperRoots } from "./cropper-preview";
import type { CurrentState } from "./model";
import type { CropperOptions } from "./options";

export const keyboardHooks = (
    handleCropKey: (event: KeyboardEvent) => void,
    state$: Stream<CurrentState>,
    isDisposed: () => boolean
) => {
    let release: (() => void) | undefined;
    const handleKey = (event: KeyboardEvent) => {
        const control = event.currentTarget as HTMLElement;
        const root = control.getRootNode();
        if (event.target === control && "activeElement" in root && root.activeElement === control) handleCropKey(event);
    };
    const destroy = () => {
        release?.();
        release = undefined;
    };
    const insert = ({ elm }: VNode) => {
        if (isDisposed()) return;
        const control = elm as HTMLElement;
        const instructions = control.firstElementChild!;
        cropperRoots.add(control);
        control.addEventListener("keydown", handleKey);
        const subscription = state$.subscribe({
            next: ({ cropper }) => (instructions.textContent = instructionText(cropper?.options))
        });
        release = () => {
            subscription.unsubscribe();
            control.removeEventListener("keydown", handleKey);
            cropperRoots.delete(control);
        };
    };
    return { insert, destroy };
};

export const view = (
    imageSelector: string,
    onImageElement: (element: HTMLImageElement | undefined) => void,
    keyboard?: ReturnType<typeof keyboardHooks>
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
                    hook: keyboard
                },
                [p(`#${instructionsId}`)]
            ),
            image
        ])
    );
};

const instructionText = (options?: CropperOptions): string =>
    [
        "Press Enter to create a selection.",
        options?.cropBoxMovable && "Use arrow keys to move it.",
        options?.cropBoxResizable && "Hold Shift and press Right or Down to enlarge it, or Left or Up to shrink it."
    ]
        .filter(Boolean)
        .join(" ");
