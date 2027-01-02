import Cropper from "cropperjs";
import type { CropperRuntime } from "./cropper-runtime";
import {
    attachPreviews,
    cropperRoots,
    overlapsCropper,
    resolvePreviews,
    PreviewElement,
    PreviewHandle
} from "./cropper-preview";

export const reportCropperError = (element: HTMLImageElement, options: Cropper.Options, detail: unknown): void => {
    if (options.error) element.addEventListener("error", options.error as EventListener, { once: true });
    element.dispatchEvent(new CustomEvent("error", { detail, bubbles: true, cancelable: true }));
};

// Cropper.js 1.7.0 omits its runtime fields and lifecycle hooks from its public declarations.
type ImageConstructor<T> = new (element: HTMLImageElement, options: Cropper.Options) => T;
const NativeCropper: ImageConstructor<Cropper> = Cropper;
const RuntimeCropper = NativeCropper as ImageConstructor<CropperRuntime>;

const emptyPreviews = Object.freeze([]);

export class DOMCropper extends RuntimeCropper {
    declare private previewHandle: PreviewHandle | undefined;
    private resizeMeasurement: Cropper.ContainerData | undefined;

    get previews(): readonly PreviewElement[] {
        return this.previewHandle?.active ?? emptyPreviews;
    }

    override clear(): this {
        // Finish hiding the box and removing the modal before a crop listener can recreate it.
        this.updateGeometry(() => super.clear());
        return this;
    }

    override enable(): this {
        const wasDisabled = this.disabled;
        super.enable();
        if (wasDisabled && !this.disabled) {
            const published = this.updateGeometry(() => {
                if (this.options.responsive) this.resize();
                this.options.applyPendingRatio?.();
            });
            if (!published && this.previews.length) this.preview();
        }
        return this;
    }

    // These Cropper.js 1.7.0 hooks set the policy before each image starts loading.
    override clone(): void {
        const { element, options, url } = this;
        const crossOriginRequest = options.checkCrossOrigin && isCrossOriginImage(url, element.ownerDocument);
        this.crossOrigin = element.crossOrigin || (crossOriginRequest ? "anonymous" : null);
        this.crossOriginUrl = crossOriginRequest ? timestampUrl(url) : url;

        const image = this.createDerivedImage(element.alt || "The image to crop", this.crossOrigin);
        this.image = image;
        image.onload = this.start.bind(this);
        if (typeof options.error === "function")
            element.addEventListener("error", options.error as EventListener, { once: true });
        image.onerror = error => {
            this.stop();
            reportCropperError(element, options, error);
        };
        image.classList.add("cropper-hide");
        image.src = this.crossOriginUrl;
        element.parentNode!.insertBefore(image, element.nextSibling);
    }

    override start(): void {
        const { image, element } = this;
        if (!image) return;
        image.onload = null;
        image.onerror = null;
        this.sizing = true;

        const document = element.ownerDocument;
        const isIOSWebKit = /(?:iPad|iPhone|iPod).*?AppleWebKit/i.test(document.defaultView?.navigator.userAgent ?? "");
        const sizingImage = this.createDerivedImage("", image.crossOrigin);
        this.sizingImage = sizingImage;
        if (!isIOSWebKit) {
            sizingImage.style.cssText =
                "left:0;max-height:none!important;max-width:none!important;min-height:0!important;" +
                "min-width:0!important;opacity:0;image-orientation:0deg;position:absolute;top:0;z-index:-1";
        }
        // Without a layout box, width and height reflect the intrinsic dimensions.
        sizingImage.style.setProperty("display", "none", "important");
        sizingImage.onload = () => {
            if (this.sizingImage !== sizingImage) return;
            const { width, height } = sizingImage;
            releaseSizingImage(this, sizingImage);
            this.finishSizing(width, height);
        };
        sizingImage.onerror = error => {
            if (!this.sizing || this.sizingImage !== sizingImage) return;
            cancelSizing(this, () => this.uncreate());
            reportCropperError(element, this.options, error);
        };
        if (!isIOSWebKit) (document.body || document.documentElement).appendChild(sizingImage);
        sizingImage.src = image.src;
    }

    prepareReplacement(image: HTMLImageElement, resolvedUrl: string): void {
        const { referrerPolicy } = this.element;
        image.referrerPolicy = referrerPolicy;
        this.viewBoxImage.referrerPolicy = referrerPolicy;
        // The view-box src getter can resolve a relative URL against a later document base.
        this.previewHandle?.prepareReplacement(resolvedUrl, referrerPolicy);
    }

    build(): void {
        const { image } = this;
        if (!this.sized || this.ready || !image) return;

        let previews: PreviewElement[];
        try {
            previews = resolvePreviews(this.element.ownerDocument, this.options.preview);
            if (previews.some(preview => preview.contains(this.element))) {
                throw new Error("A preview target cannot contain the cropper source element.");
            }
            if (previews.some(overlapsCropper)) {
                throw new Error("A preview target cannot overlap another mounted cropper.");
            }
        } catch (error) {
            this.stop();
            reportCropperError(this.element, this.options, error);
            return;
        }

        Object.assign(this, buildUI(this.element.ownerDocument, this.options));
        this.container = this.element.parentNode as HTMLElement;
        this.canvas.appendChild(image);
        this.element.classList.add("cropper-hidden");
        cropperRoots.add(this.cropper);
        this.container.insertBefore(this.cropper, this.element.nextSibling);
        image.classList.remove("cropper-hide");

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

        const restore = this.options.restore && previous.width > 0 && previous.height > 0;
        const selection = restore && { canvas: this.getCanvasData(), cropBox: this.getCropBoxData() };
        this.updateGeometry(() => {
            this.renderResize(current);
            // Cropper.js initCanvas ignores scaling and rotations other than quarter turns.
            this.renderCanvas(false, true);
            if (!selection) return;

            const ratio = resizeRatio(previous, this.containerData);
            this.setCanvasData(scaleBox(selection.canvas, ratio));
            this.setCropBoxData(scaleBox(selection.cropBox, ratio));
        });
    }

    initPreview(previews: PreviewElement[]): void {
        const createImage = () => {
            const image = this.createDerivedImage(this.element.alt || "The image to preview", this.crossOrigin);
            image.src = this.crossOrigin ? this.crossOriginUrl : this.url;
            return image;
        };
        this.viewBoxImage = createImage();
        this.viewBox.appendChild(this.viewBoxImage);
        this.previewHandle = attachPreviews(previews, this, createImage);
    }

    resetPreview(): void {
        this.previewHandle?.release();
        cropperRoots.delete(this.cropper);
    }

    private createDerivedImage(alt: string, crossOrigin?: HTMLImageElement["crossOrigin"]): HTMLImageElement {
        const image = this.element.ownerDocument.createElement("img");
        image.referrerPolicy = this.element.referrerPolicy;
        if (crossOrigin) image.crossOrigin = crossOrigin;
        image.alt = alt;
        return image;
    }

    private finishSizing(naturalWidth: number, naturalHeight: number): void {
        this.imageData = Object.assign(this.imageData ?? {}, {
            naturalWidth,
            naturalHeight,
            aspectRatio: naturalWidth / naturalHeight
        });
        this.initialImageData = { ...this.imageData };
        this.sizing = false;
        this.sized = true;
        this.build();
    }

    private renderResize(measurement: Cropper.ContainerData): void {
        this.resizeMeasurement = measurement;
        this.render();
        if (this.imageData?.rotate === this.initialImageData?.rotate) return;

        // Cropper.js snapshots the current rotation during render. Rebuild only the reset
        // snapshots without applying the active crop box constraints to the initial canvas.
        const initial: CropperRuntime = Object.create(this);
        initial.imageData = { ...this.initialImageData };
        initial.cropped = false;
        initial.initCanvas();
        initial.initCropBox();
        this.initialCanvasData = initial.initialCanvasData;
        this.initialCropBoxData = initial.initialCropBoxData;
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

        const queuedRatio = options.getPendingRatio?.();
        if (queuedRatio !== undefined) options.aspectRatio = queuedRatio;
        this.render();
        this.ready = true;
        this.setDragMode(options.dragMode);
        this.bind();
        this.initializeCrop();

        if (typeof options.ready === "function")
            element.addEventListener("ready", options.ready as EventListener, { once: true });
        element.dispatchEvent(new CustomEvent("ready", { bubbles: true, cancelable: true }));
    }

    private initializeCrop(): void {
        const { autoCrop, data } = this.options;
        if (!autoCrop || !data) {
            if (autoCrop) this.crop();
            if (data) this.setData(data);
            return;
        }

        this.updateGeometry(() => {
            this.crop();
            this.setData(data);
        });
    }

    private updateGeometry(update: () => void): boolean {
        // Cropper.js calls output synchronously while applying intermediate geometry.
        const output = this.output;
        let pending = false;
        this.output = () => {
            pending = true;
        };
        try {
            update();
        } finally {
            this.output = output;
        }
        if (pending) this.output();
        return pending;
    }
}

const releaseSizingImage = (instance: CropperRuntime, sizingImage: HTMLImageElement): void => {
    sizingImage.onload = null;
    sizingImage.onerror = null;
    sizingImage.remove();
    if (instance.sizingImage === sizingImage) delete instance.sizingImage;
};

const removeSizingImages = (
    instance: CropperRuntime,
    sizingImage: CropperRuntime["sizingImage"],
    image: CropperRuntime["image"]
): void => {
    if (sizingImage) releaseSizingImage(instance, sizingImage);
    image?.remove();
    if (instance.image === image) {
        instance.image = null;
    }
};

export const cancelSizing = <T>(instance: CropperRuntime, cancel: () => T): T => {
    // Cropper.js 1.7.0 clears the sizing callback without removing either image.
    const { sizing, sizingImage, image } = instance;
    try {
        return cancel();
    } finally {
        if (sizing) removeSizingImages(instance, sizingImage, image);
    }
};

const isCrossOriginImage = (url: string, document: Document): boolean => {
    if (url.startsWith("data:")) return false;
    try {
        const { protocol, origin } = new URL(url, document.baseURI);
        return (protocol === "http:" || protocol === "https:") && origin !== document.location?.origin;
    } catch {
        return false;
    }
};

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
