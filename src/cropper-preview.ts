import type Cropper from "cropperjs";
import type { DOMCropper } from "./dom-cropper";

type PreviewData = {
    width: number;
    height: number;
    style: string | null;
    children: Node[];
};

// Cropper.js uses this property to scale the preview during rendering.
export type PreviewElement = HTMLElement & { cropperPreview?: PreviewData };

type Attachment = {
    owner: DOMCropper;
    image: HTMLImageElement;
    style: string | null;
};

export const cropperRoots = new WeakSet<Element>();

export const overlapsCropper = (target: PreviewElement): boolean => {
    for (let node: Element | null = target; node; node = node.parentElement) {
        if (cropperRoots.has(node)) return true;
    }
    return Array.from(target.querySelectorAll("*")).some(node => cropperRoots.has(node));
};

const attachments = new WeakMap<PreviewElement, Attachment[]>();

export const ownsPreview = (element: PreviewElement, owner: DOMCropper): boolean =>
    activeAttachment(attachments.get(element))?.owner === owner;

export const attachPreviews = (
    elements: PreviewElement[],
    owner: DOMCropper,
    createImage: () => HTMLImageElement
): PreviewElement[] => {
    elements.forEach(element => {
        if (attachments.has(element)) return;
        element.cropperPreview = {
            width: element.offsetWidth,
            height: element.offsetHeight,
            style: element.getAttribute("style"),
            children: Array.from(element.childNodes)
        };
        attachments.set(element, []);
    });
    elements.forEach(element => {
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
        active?.owner.invalidatePreviews();
        element.replaceChildren(image);
    });
    return elements;
};

export const restorePreviews = (elements: PreviewElement[], owner: DOMCropper): void => {
    const resumed = new Set<DOMCropper>();
    elements.forEach(element => {
        const stack = attachments.get(element)!;
        const wasActive = ownsPreview(element, owner);
        stack.splice(
            stack.findIndex(attachment => attachment.owner === owner),
            1
        );
        if (!wasActive) return;

        const active = activeAttachment(stack);
        if (active) {
            active.owner.invalidatePreviews();
            restoreStyle(element, active.style);
            active.image.src = active.owner.viewBoxImage.src;
            element.replaceChildren(active.image);
            resumed.add(active.owner);
            return;
        }

        const data = element.cropperPreview!;
        restoreStyle(element, data.style);
        element.replaceChildren(...data.children);
        delete element.cropperPreview;
        attachments.delete(element);
    });
    resumed.forEach(cropper => cropper.preview());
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
