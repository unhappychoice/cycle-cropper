import type Cropper from "cropperjs";
import type { CropperRuntime } from "./cropper-runtime";

type PreviewData = {
    width: number;
    height: number;
    style: string | null;
    children: Node[];
};

// Cropper.js uses this property to scale the preview during rendering.
export type PreviewElement = HTMLElement & { cropperPreview?: PreviewData };

type PreviewCropper = Pick<CropperRuntime, "preview" | "viewBoxImage">;

type Owner = {
    cropper: PreviewCropper;
    cached?: readonly PreviewElement[];
};

type Attachment = {
    owner: Owner;
    image: HTMLImageElement;
    style: string | null;
};

const attachments = new WeakMap<PreviewElement, Attachment[]>();

export type PreviewHandle = {
    readonly active: readonly PreviewElement[];
    release(): void;
};

export const attachPreviews = (
    targets: PreviewElement[],
    cropper: PreviewCropper,
    createImage: () => HTMLImageElement
): PreviewHandle => {
    const owner: Owner = { cropper };
    let elements = [...targets];
    elements.forEach(savePreview);
    elements.forEach(element => attachPreview(element, owner, createImage));
    return {
        get active() {
            return (owner.cached ??= Object.freeze(
                elements.filter(element => activeAttachment(attachments.get(element))?.owner === owner)
            ));
        },
        release() {
            if (!elements.length) return;
            const attached = elements;
            elements = [];
            delete owner.cached;
            const resumed = new Set<PreviewCropper>();
            attached.forEach(element => restorePreview(element, owner, resumed));
            resumed.forEach(cropper => cropper.preview());
        }
    };
};

const savePreview = (element: PreviewElement): void => {
    if (attachments.has(element)) return;
    element.cropperPreview = {
        width: element.offsetWidth,
        height: element.offsetHeight,
        style: element.getAttribute("style"),
        children: Array.from(element.childNodes)
    };
    attachments.set(element, []);
};

const attachPreview = (element: PreviewElement, owner: Owner, createImage: () => HTMLImageElement): void => {
    const stack = attachments.get(element)!;
    const active = activeAttachment(stack);
    if (active) {
        active.style = element.getAttribute("style");
        restoreStyle(element, element.cropperPreview!.style);
    }
    const image = createImage();
    image.style.cssText =
        "display:block;width:100%;height:auto;min-width:0!important;min-height:0!important;" +
        "max-width:none!important;max-height:none!important;image-orientation:0deg!important;";
    stack.push({ owner, image, style: element.getAttribute("style") });
    delete active?.owner.cached;
    element.replaceChildren(image);
};

const restorePreview = (element: PreviewElement, owner: Owner, resumed: Set<PreviewCropper>): void => {
    const stack = attachments.get(element)!;
    if (activeAttachment(stack)?.owner !== owner) {
        const index = stack.findIndex(attachment => attachment.owner === owner);
        if (index >= 0) stack.splice(index, 1);
        return;
    }
    stack.pop();

    const active = activeAttachment(stack);
    if (active) {
        delete active.owner.cached;
        restoreStyle(element, active.style);
        active.image.src = active.owner.cropper.viewBoxImage.src;
        element.replaceChildren(active.image);
        resumed.add(active.owner.cropper);
        return;
    }

    const data = element.cropperPreview!;
    restoreStyle(element, data.style);
    element.replaceChildren(...data.children);
    delete element.cropperPreview;
    attachments.delete(element);
};

const restoreStyle = (element: PreviewElement, style: string | null): void => {
    if (style === null) element.removeAttribute("style");
    else element.setAttribute("style", style);
};

const activeAttachment = (stack: Attachment[] = []): Attachment | undefined => stack[stack.length - 1];

export const resolvePreviews = (document: Document, preview: Cropper.Options["preview"]): PreviewElement[] => {
    if (typeof preview === "string") return preview ? Array.from(document.querySelectorAll(preview)) : [];
    if (!preview) return [];
    return "querySelector" in preview ? [preview as HTMLElement] : Array.from(new Set(preview));
};
