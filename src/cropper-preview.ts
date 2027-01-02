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
    src: string;
    referrerPolicy: string;
    cached?: readonly PreviewElement[];
};

type Attachment = {
    element: PreviewElement;
    previous: Attachment | undefined;
    next: Attachment | undefined;
    owner: Owner;
    image: HTMLImageElement;
    needsRefresh?: boolean;
    style: string | null;
};

const mountedRoots = new WeakSet<Element>();
const shadowRoots = new WeakMap<Element, ShadowRoot>();

const shadowRootOf = (element: Element): ShadowRoot | undefined => {
    const root = element.getRootNode?.();
    return root?.nodeType === 11 && "host" in root ? (root as ShadowRoot) : undefined;
};

export const cropperRoots = {
    add(element: Element): void {
        mountedRoots.add(element);
        // Closed roots are only accessible from inside the shadow tree.
        for (let root = shadowRootOf(element); root; root = shadowRootOf(root.host)) {
            shadowRoots.set(root.host, root);
        }
    },
    delete: (element: Element) => mountedRoots.delete(element)
};

export const containsSource = (target: Element, source: Element): boolean => {
    if (target.contains(source)) return true;
    for (let root = shadowRootOf(source); root; root = shadowRootOf(root.host)) {
        if (target !== root.host && target.contains(root.host)) return true;
    }
    return false;
};

export const overlapsCropper = (target: PreviewElement): boolean => {
    for (let node: Element | null = target; node; node = node.parentElement) {
        if (mountedRoots.has(node)) return true;
    }
    return containsCropper(target);
};

const containsCropper = (target: Element | ShadowRoot): boolean =>
    Array.from(target.querySelectorAll("*")).some(node => {
        const shadow = node.shadowRoot ?? shadowRoots.get(node);
        return mountedRoots.has(node) || (!!shadow && containsCropper(shadow));
    });

const activeAttachments = new WeakMap<PreviewElement, Attachment>();

export type PreviewHandle = {
    readonly active: readonly PreviewElement[];
    prepareReplacement(src: string, referrerPolicy: string): void;
    release(): void;
};

export const attachPreviews = (
    targets: PreviewElement[],
    cropper: PreviewCropper,
    createImage: () => HTMLImageElement
): PreviewHandle | undefined => {
    if (!targets.length) return undefined;

    const { src, referrerPolicy } = cropper.viewBoxImage;
    const owner: Owner = { cropper, src, referrerPolicy };
    const elements = [...targets];
    elements.forEach(savePreview);
    let attached = elements.map(element => attachPreview(element, owner, createImage));
    return {
        get active() {
            return (owner.cached ??= Object.freeze(attached.filter(entry => !entry.next).map(entry => entry.element)));
        },
        prepareReplacement(src, referrerPolicy) {
            owner.src = src;
            owner.referrerPolicy = referrerPolicy;
            attached.forEach(entry => {
                if (entry.next) entry.needsRefresh = true;
                else applyReferrerPolicy(entry);
            });
        },
        release() {
            if (!attached.length) return;
            const released = attached;
            attached = [];
            delete owner.cached;
            const resumed = new Set<PreviewCropper>();
            released.forEach(entry => restorePreview(entry, resumed));
            resumed.forEach(cropper => cropper.preview());
        }
    };
};

const savePreview = (element: PreviewElement): void => {
    if (activeAttachments.has(element)) return;
    element.cropperPreview = {
        width: element.offsetWidth,
        height: element.offsetHeight,
        style: element.getAttribute("style"),
        children: Array.from(element.childNodes)
    };
};

const attachPreview = (element: PreviewElement, owner: Owner, createImage: () => HTMLImageElement): Attachment => {
    const active = activeAttachments.get(element);
    if (active) {
        active.style = element.getAttribute("style");
        restoreStyle(element, element.cropperPreview!.style);
    }
    const image = createImage();
    image.style.cssText =
        "display:block;width:100%;height:auto;min-width:0!important;min-height:0!important;" +
        "max-width:none!important;max-height:none!important;image-orientation:0deg!important;";
    const entry = { element, owner, image, style: element.getAttribute("style"), previous: active, next: undefined };
    if (active) active.next = entry;
    activeAttachments.set(element, entry);
    delete active?.owner.cached;
    element.replaceChildren(image);
    return entry;
};

const applyReferrerPolicy = ({ image, owner }: Attachment): void => {
    image.referrerPolicy = owner.referrerPolicy;
};

const restorePreview = (entry: Attachment, resumed: Set<PreviewCropper>): void => {
    const { element, previous, next } = entry;
    if (previous) previous.next = next;
    if (next) {
        next.previous = previous;
        return;
    }

    if (previous) {
        activeAttachments.set(element, previous);
        delete previous.owner.cached;
        restoreStyle(element, previous.style);
        if (previous.needsRefresh || previous.image.src !== previous.owner.src) {
            applyReferrerPolicy(previous);
            previous.image.src = previous.owner.src;
            previous.needsRefresh = false;
        }
        element.replaceChildren(previous.image);
        resumed.add(previous.owner.cropper);
        return;
    }

    const data = element.cropperPreview!;
    restoreStyle(element, data.style);
    element.replaceChildren(...data.children);
    delete element.cropperPreview;
    activeAttachments.delete(element);
};

const restoreStyle = (element: PreviewElement, style: string | null): void => {
    if (style === null) element.removeAttribute("style");
    else element.setAttribute("style", style);
};

export const resolvePreviews = (document: Document, preview: Cropper.Options["preview"]): PreviewElement[] => {
    if (typeof preview === "string") return preview ? Array.from(document.querySelectorAll(preview)) : [];
    if (!preview) return [];
    return "querySelector" in preview ? [preview as HTMLElement] : Array.from(new Set(preview));
};
