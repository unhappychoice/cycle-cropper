import type Cropper from "cropperjs";

type PreviewData = {
    width: number;
    height: number;
    style: string | null;
    children: Node[];
};

// Cropper.js uses this property to scale the preview during rendering.
export type PreviewElement = HTMLElement & { cropperPreview?: PreviewData };

export const attachPreviews = (
    document: Document,
    preview: Cropper.Options["preview"],
    createImage: () => HTMLImageElement
): PreviewElement[] => {
    const elements = Array.from(new Set(resolvePreviews(document, preview)));
    elements.forEach(element => {
        element.cropperPreview = {
            width: element.offsetWidth,
            height: element.offsetHeight,
            style: element.getAttribute("style"),
            children: Array.from(element.childNodes)
        };
    });
    elements.forEach(element => {
        const image = createImage();
        image.style.cssText =
            "display:block;width:100%;height:auto;min-width:0!important;min-height:0!important;" +
            "max-width:none!important;max-height:none!important;image-orientation:0deg!important;";
        element.replaceChildren(image);
    });
    return elements;
};

export const restorePreviews = (elements: PreviewElement[]): void => {
    elements.forEach(element => {
        const data = element.cropperPreview!;
        if (data.style === null) element.removeAttribute("style");
        else element.setAttribute("style", data.style);
        element.replaceChildren(...data.children);
        delete element.cropperPreview;
    });
};

const resolvePreviews = (document: Document, preview: Cropper.Options["preview"]): PreviewElement[] => {
    if (typeof preview === "string") return preview ? Array.from(document.querySelectorAll(preview)) : [];
    if (!preview) return [];
    return "querySelector" in preview ? [preview as HTMLElement] : Array.from(preview);
};
