import Cropper from "cropperjs";
import type { CropperOptions } from "./options";
import { attachPreviews, ownsPreview, resolvePreviews, restorePreviews, PreviewElement } from "./cropper-preview";

export const reportCropperError = (element: HTMLImageElement, options: Cropper.Options, detail: unknown): void => {
    if (options.error) element.addEventListener("error", options.error as EventListener, { once: true });
    element.dispatchEvent(new CustomEvent("error", { detail, bubbles: true, cancelable: true }));
};

// Cropper.js 1.7.0 calls these hooks during construction and on each rebuild.
export class DOMCropper extends Cropper {
    declare element: HTMLImageElement;
    declare options: Required<Pick<Cropper.Options, "viewMode" | "dragMode" | "aspectRatio" | "initialAspectRatio">> &
        CropperOptions;
    declare image: HTMLImageElement;
    declare sizingImage: HTMLImageElement;
    declare sizing: boolean;
    declare imageData: Cropper.ImageData;
    declare initialImageData: Cropper.ImageData;
    declare sized: boolean;
    declare ready: boolean;
    declare container: HTMLElement;
    declare cropper: HTMLElement;
    declare canvas: HTMLElement;
    declare dragBox: HTMLElement;
    declare cropBox: HTMLElement;
    declare viewBox: HTMLElement;
    declare face: HTMLElement;
    declare viewBoxImage: HTMLImageElement;
    declare private attachedPreviews?: PreviewElement[];
    declare private activePreviews?: readonly PreviewElement[];
    declare crossOrigin?: string;
    declare crossOriginUrl: string;
    declare url: string;
    declare bind: () => void;
    declare stop: () => void;
    declare render: () => void;
    declare preview: () => void;
    declare disabled: boolean;
    declare containerData: Cropper.ContainerData;
    private resizeMeasurement: Cropper.ContainerData | undefined;

    get previews(): readonly PreviewElement[] {
        return (this.activePreviews ??= Object.freeze(
            this.attachedPreviews?.filter(element => ownsPreview(element, this)) ?? []
        ));
    }

    invalidatePreviews(): void {
        delete this.activePreviews;
    }

    // These Cropper.js 1.7.0 hooks set the policy before each image starts loading.
    clone(): void {
        const { element, options, url } = this;
        const location = element.ownerDocument.location;
        const origin = url.match(/^(\w+:)\/\/([^:/?#]*):?(\d*)/i);
        const crossOriginRequest =
            options.checkCrossOrigin &&
            origin &&
            (origin[1] !== location.protocol || origin[2] !== location.hostname || origin[3] !== location.port);
        this.crossOrigin = element.crossOrigin || (crossOriginRequest ? "anonymous" : "");
        this.crossOriginUrl = crossOriginRequest ? timestampUrl(url) : url;

        const image = this.createDerivedImage(element.alt || "The image to crop", this.crossOrigin);
        this.image = image;
        image.onload = this.start.bind(this);
        if (typeof options.error === "function")
            element.addEventListener("error", options.error as EventListener, { once: true });
        image.onerror = error => {
            element.dispatchEvent(new CustomEvent("error", { detail: error, bubbles: true, cancelable: true }));
            this.stop();
        };
        image.classList.add("cropper-hide");
        image.src = this.crossOriginUrl;
        element.parentNode!.insertBefore(image, element.nextSibling);
    }

    start(): void {
        const { image, element } = this;
        image.onload = null;
        image.onerror = null;
        this.sizing = true;

        const document = element.ownerDocument;
        const isIOSWebKit = /(?:iPad|iPhone|iPod).*?AppleWebKit/i.test(document.defaultView?.navigator.userAgent ?? "");
        const sizingImage = this.createDerivedImage("");
        this.sizingImage = sizingImage;
        sizingImage.onload = () => {
            this.finishSizing(sizingImage.width, sizingImage.height);
            if (!isIOSWebKit) sizingImage.remove();
        };
        sizingImage.src = image.src;
        if (!isIOSWebKit) {
            sizingImage.style.cssText =
                "left:0;max-height:none!important;max-width:none!important;min-height:0!important;" +
                "min-width:0!important;opacity:0;image-orientation:0deg;position:absolute;top:0;z-index:-1";
            (document.body || document.documentElement).appendChild(sizingImage);
        }
    }

    updateReplacementReferrerPolicy(): void {
        const { referrerPolicy } = this.element;
        this.image.referrerPolicy = referrerPolicy;
        this.viewBoxImage.referrerPolicy = referrerPolicy;
        this.previews.forEach(preview => {
            preview.getElementsByTagName("img")[0]!.referrerPolicy = referrerPolicy;
        });
    }

    build(): void {
        if (!this.sized || this.ready) return;

        let previews: PreviewElement[];
        try {
            previews = resolvePreviews(this.element.ownerDocument, this.options.preview);
            if (previews.some(preview => preview.contains(this.element))) {
                throw new Error("A preview target cannot contain the cropper source element.");
            }
        } catch (error) {
            this.stop();
            reportCropperError(this.element, this.options, error);
            return;
        }

        Object.assign(this, buildUI(this.element.ownerDocument, this.options));
        this.container = this.element.parentNode as HTMLElement;
        this.canvas.appendChild(this.image);
        this.element.classList.add("cropper-hidden");
        this.container.insertBefore(this.cropper, this.element.nextSibling);
        this.image.classList.remove("cropper-hide");

        this.initPreview(previews);
        this.finishBuild();
    }

    initContainer(): void {
        this.containerData = this.resizeMeasurement ?? this.measureContainer();
        this.resizeMeasurement = undefined;
        const { width, height } = this.containerData;
        this.cropper.style.width = `${width}px`;
        this.cropper.style.height = `${height}px`;
    }

    resize(): void {
        if (this.disabled) return;

        const previous = this.containerData;
        const current = this.measureContainer();
        if (current.width === previous.width && current.height === previous.height) return;

        if (!this.options.restore || previous.width === 0 || previous.height === 0) {
            this.renderResize(current);
            return;
        }

        const canvasData = this.getCanvasData();
        const cropBoxData = this.getCropBoxData();
        this.renderResize(current);
        const ratio = resizeRatio(previous, this.containerData);
        this.setCanvasData(scaleBox(canvasData, ratio));
        this.setCropBoxData(scaleBox(cropBoxData, ratio));
    }

    initPreview(previews: PreviewElement[]): void {
        const createImage = () => {
            const image = this.createDerivedImage(this.element.alt || "The image to preview", this.crossOrigin);
            image.src = this.crossOrigin ? this.crossOriginUrl : this.url;
            return image;
        };
        this.viewBoxImage = createImage();
        this.viewBox.appendChild(this.viewBoxImage);
        this.attachedPreviews = attachPreviews(previews, this, createImage);
        this.invalidatePreviews();
    }

    resetPreview(): void {
        const elements = this.attachedPreviews ?? [];
        this.attachedPreviews = [];
        this.invalidatePreviews();
        restorePreviews(elements, this);
    }

    private createDerivedImage(alt: string, crossOrigin?: string): HTMLImageElement {
        const image = this.element.ownerDocument.createElement("img");
        image.referrerPolicy = this.element.referrerPolicy;
        if (crossOrigin) image.crossOrigin = crossOrigin;
        image.alt = alt;
        return image;
    }

    private finishSizing(naturalWidth: number, naturalHeight: number): void {
        Object.assign(this.imageData, { naturalWidth, naturalHeight, aspectRatio: naturalWidth / naturalHeight });
        this.initialImageData = { ...this.imageData };
        this.sizing = false;
        this.sized = true;
        this.build();
    }

    private renderResize(measurement: Cropper.ContainerData): void {
        this.resizeMeasurement = measurement;
        this.render();
    }

    private measureContainer(): Cropper.ContainerData {
        const { container, cropper, element, options } = this;
        cropper.classList.add("cropper-hidden");
        element.classList.remove("cropper-hidden");
        try {
            return {
                width: effectiveSize(container.offsetWidth, options.minContainerWidth, 200),
                height: effectiveSize(container.offsetHeight, options.minContainerHeight, 100)
            };
        } finally {
            element.classList.add("cropper-hidden");
            cropper.classList.remove("cropper-hidden");
        }
    }

    private finishBuild(): void {
        const { element, options } = this;
        options.initialAspectRatio = Math.max(0, options.initialAspectRatio) || NaN;
        options.aspectRatio = Math.max(0, options.aspectRatio) || NaN;
        options.viewMode = (Math.max(0, Math.min(3, Math.round(options.viewMode))) || 0) as Cropper.ViewMode;

        const queuedRatio = options.data ? options.getPendingRatio?.() : undefined;
        if (queuedRatio !== undefined) options.aspectRatio = queuedRatio;
        this.render();
        this.ready = true;
        this.setDragMode(options.dragMode);
        // Defer event binding until the automatic box gives way to the saved selection.
        if (queuedRatio === undefined) this.bind();
        if (options.autoCrop) this.crop();
        if (queuedRatio !== undefined) this.bind();
        this.setData(options.data!);

        if (typeof options.ready === "function")
            element.addEventListener("ready", options.ready as EventListener, { once: true });
        element.dispatchEvent(new CustomEvent("ready", { bubbles: true, cancelable: true }));
    }
}

const timestampUrl = (url: string): string => {
    const hashIndex = url.indexOf("#");
    const base = hashIndex === -1 ? url : url.slice(0, hashIndex);
    const hash = hashIndex === -1 ? "" : url.slice(hashIndex);
    return `${base}${base.includes("?") ? "&" : "?"}timestamp=${Date.now()}${hash}`;
};

const effectiveSize = (size: number, minimum: number | undefined, fallback: number) => {
    const configured = Number(minimum);
    return Math.max(size, configured >= 0 ? configured : fallback);
};

const resizeRatio = (previous: Cropper.ContainerData, current: Cropper.ContainerData) => {
    const ratioX = current.width / previous.width;
    const ratioY = current.height / previous.height;
    return Math.abs(ratioX - 1) > Math.abs(ratioY - 1) ? ratioX : ratioY;
};

const scaleBox = ({ left, top, width, height }: Cropper.CropBoxData, ratio: number): Cropper.CropBoxData => ({
    left: left * ratio,
    top: top * ratio,
    width: width * ratio,
    height: height * ratio
});

const buildUI = (document: Document, options: Cropper.Options) => {
    const create = (tag: "div" | "span", name: string) => {
        const element = document.createElement(tag);
        element.className = `cropper-${name}`;
        return element;
    };
    const cropper = create("div", "container");
    cropper.setAttribute("touch-action", "none");
    cropper.classList.toggle("cropper-bg", !!options.background);
    const wrapBox = create("div", "wrap-box");
    const canvas = create("div", "canvas");
    wrapBox.appendChild(canvas);
    const dragBox = create("div", "drag-box");
    const cropBox = create("div", "crop-box cropper-hidden");
    const viewBox = create("span", "view-box");
    const face = create("span", "face");
    face.classList.toggle("cropper-invisible", !options.highlight);
    if (options.cropBoxMovable) {
        face.classList.add("cropper-move");
        face.dataset["cropperAction"] = "all";
    }

    const dashed = ["h", "v"].map(axis => create("span", `dashed dashed-${axis}`));
    dashed.forEach(line => line.classList.toggle("cropper-hidden", !options.guides));
    const center = create("span", "center");
    center.classList.toggle("cropper-hidden", !options.center);
    const handles = (name: string, directions: string[]) =>
        directions.map(direction => {
            const handle = create("span", `${name} ${name}-${direction}`);
            handle.dataset["cropperAction"] = direction;
            handle.classList.toggle("cropper-hidden", !options.cropBoxResizable);
            return handle;
        });
    const sides = ["e", "n", "w", "s"];
    cropBox.append(
        viewBox,
        ...dashed,
        center,
        face,
        ...handles("line", sides),
        ...handles("point", [...sides, "ne", "nw", "sw", "se"])
    );
    cropper.append(wrapBox, dragBox, cropBox);
    return { cropper, canvas, dragBox, cropBox, viewBox, face };
};
