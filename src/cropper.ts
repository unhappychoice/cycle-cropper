import Cropper from "cropperjs";
import { DOMCropper, reportCropperError } from "./dom-cropper";
import type { CropperInstance as PublicCropperInstance } from "./interfaces";
import type { CropperOptions } from "./options";
import { exceedsInlineJpegLimit, requestOrientation } from "./orientation";

type CropperElement = HTMLImageElement & { cropper?: Cropper };

type CropperWithOptions = Cropper & { options: Cropper.Options };

const sameSizeReplacements = new WeakSet<Cropper>();

export const isReplacementReady = (cropper: Cropper): boolean => {
    if (!sameSizeReplacements.has(cropper)) return true;

    const { image } = cropper as CropperInstance;
    // While a replacement is pending, the clone can still expose the previous image.
    return !!image?.complete && image.currentSrc === image.src && image.naturalWidth > 0;
};

export const createCropper = (
    element: HTMLImageElement,
    options: CropperOptions,
    initialImage?: string,
    onDestroy?: () => void,
    isEmittingEvent?: () => boolean
) => {
    const { error, ready } = options;
    let initialData = options.data;
    let appliedImage = initialImage;
    let reportedLoadError = false;
    let replacementScheduled = false;
    let handlingLoadError = false;
    let destroyed = false;
    let pendingReplacement: (() => void) | undefined;
    let stopObservingReplacement: (() => void) | undefined;

    // Batch synchronous stream emissions and let Cropper finish its current callback.
    const scheduleReplacement = () => {
        if (replacementScheduled) return;
        replacementScheduled = true;
        queueMicrotask(() => {
            const replace = pendingReplacement;
            pendingReplacement = undefined;
            replacementScheduled = false;
            handlingLoadError = false;
            if (!destroyed) replace?.();
        });
    };

    const applyImage = (image: string): void => {
        const { disabled } = cropper as CropperInstance;
        if (!image || disabled || appliedImage === image) return;

        try {
            cropper.replace(image);
        } catch {
            appliedImage = undefined;
        }
    };

    const cropperOptions = {
        ...options,
        ready(this: HTMLImageElement, event) {
            if (appliedImage === initialImage) initialData = undefined;
            ready?.call(this, event);
        },
        error(this: HTMLImageElement, event: Event) {
            if (reportedLoadError) return;
            reportedLoadError = true;
            appliedImage = undefined;
            // Cropper stops the failed load after dispatching the error event.
            handlingLoadError = true;
            scheduleReplacement();
            const instance = cropper as CropperInstance;
            const failedImage = (event as CustomEvent<Event>).detail?.target;
            // Finish clone cleanup before the callback can dispose or remount the element.
            if (failedImage && failedImage === instance.image && !sameSizeReplacements.has(cropper)) instance.stop();
            if (typeof error === "function") error.call(this, event as Cropper.ErrorEvent);
        }
    } satisfies Cropper.Options;

    let cropper: Cropper;
    try {
        cropper = new ImageCropper(element, cropperOptions);
    } catch (error) {
        // Cropper attaches itself before loading the initial image.
        const partial = (element as CropperElement).cropper;
        if (!partial) throw error;
        cancelSizing(partial, () => partial.destroy());
        element.removeAttribute("src");
        appliedImage = undefined;
        reportedLoadError = false;
        cropper = new ImageCropper(element, cropperOptions);
    }

    cropper.setCanvasData = whenReady(cropper.setCanvasData);
    cropper.move = whenReady(cropper.move);
    cropper.zoom = whenReady(cropper.zoom);
    cropper.rotate = whenReady(cropper.rotate);
    cropper.scaleX = whenReady(cropper.scaleX);
    cropper.scaleY = whenReady(cropper.scaleY);
    makeStopIdempotent(cropper as CropperInstance);
    observeSizingErrors(cropper, () => {
        appliedImage = undefined;
    });
    guardGetData(cropper);
    const replace = cropper.replace;
    cropper.replace = function replaceImage(url, hasSameSize) {
        const instance = this as CropperInstance;
        if (destroyed) return this;
        if (!url || instance.disabled) return replace.call(this, url, hasSameSize);
        if (handlingLoadError || isEmittingEvent?.()) {
            pendingReplacement = () => replaceImage.call(this, url, hasSameSize);
            scheduleReplacement();
            return this;
        }

        pendingReplacement = undefined;
        stopObservingReplacement?.();
        stopObservingReplacement = undefined;
        appliedImage = undefined;
        reportedLoadError = false;
        const image = hasSameSize && instance.ready ? instance.image : undefined;
        const replaceInPlace = !!image;
        if (replaceInPlace) {
            // Cropper leaves this listener behind after a successful load.
            element.removeEventListener("error", cropperOptions.error);
            sameSizeReplacements.add(this);
        } else {
            sameSizeReplacements.delete(this);
        }
        const result = replaceInPlace ? replace.call(this, url, hasSameSize) : reloadImage(instance, replace, url);
        // Cropper clears data in replace() before the asynchronous load builds the crop box.
        if (!replaceInPlace && url === initialImage && initialData) instance.options.data = initialData;
        appliedImage = url;
        if (image) stopObservingReplacement = observeReplacement(image, cropperOptions.error, element);
        return result;
    };

    const destroy = cropper.destroy;
    cropper.destroy = function () {
        if (destroyed) return this;
        destroyed = true;
        pendingReplacement = undefined;
        try {
            stopObservingReplacement?.();
            element.removeEventListener?.("error", cropperOptions.error);
            return cancelSizing(this, () => destroy.call(this));
        } finally {
            onDestroy?.();
        }
    };

    return {
        cropper,
        replaceImage: (image: string | undefined) => {
            if (destroyed || (cropper as CropperInstance).disabled) return;
            pendingReplacement = image === undefined ? undefined : () => applyImage(image);
            if (pendingReplacement) scheduleReplacement();
        }
    };
};

const observeReplacement = (
    image: HTMLImageElement,
    onError: EventListener,
    element: HTMLImageElement
): (() => void) => {
    const cleanup = () => {
        image.removeEventListener("load", loaded);
        image.removeEventListener("error", failed);
    };
    const loaded = () => {
        if (image.complete && image.currentSrc === image.src) cleanup();
    };
    const failed = (event: Event) => {
        // A queued error from an earlier request can arrive while the new image is loading.
        if (!image.complete || image.naturalWidth > 0) return;
        cleanup();
        element.addEventListener("error", onError, { once: true });
        element.dispatchEvent(new CustomEvent("error", { detail: event, bubbles: true, cancelable: true }));
    };
    image.addEventListener("load", loaded);
    image.addEventListener("error", failed);
    return cleanup;
};

// Cropper.js reads canvas or image data before checking readiness in these methods.
const whenReady = <Args extends unknown[]>(method: (...args: Args) => Cropper) =>
    function (this: CropperInstance, ...args: Args): Cropper {
        return this.ready ? method.apply(this, args) : this;
    };

const guardGetData = (cropper: Cropper): void => {
    const getData = cropper.getData;
    const instance: Pick<PublicCropperInstance, "getData"> = cropper;
    instance.getData = function (this: CropperInstance, rounded) {
        const { imageData, options } = this;
        if (imageData) return getData.call(this, rounded);

        return {
            x: 0,
            y: 0,
            width: 0,
            height: 0,
            ...(options.rotatable ? { rotate: 0 } : {}),
            ...(options.scalable ? { scaleX: 1, scaleY: 1 } : {})
        };
    };
};

const reloadImage = (cropper: CropperInstance, replace: Cropper["replace"], url: string): Cropper => {
    cancelGesture(cropper);
    return cancelSizing(cropper, () => replace.call(cropper, url));
};

// Cropper.js skips pointer cleanup while disabled or unbound during replacement.
const cancelGesture = (cropper: CropperInstance): void => {
    if (cropper.cropping) {
        cropper.dragBox.classList.toggle("cropper-modal", cropper.cropped && !!cropper.options.modal);
    }
    cropper.pointers = {};
    cropper.action = "";
    cropper.cropping = false;
    cropper.cropBoxDragStartData = null;
    cropper.cropBoxDragStartAction = "";
};

const makeStopIdempotent = (instance: CropperInstance): void => {
    const stop = instance.stop.bind(instance);
    // The clone error handler also calls stop after dispatching the error event.
    instance.stop = () => {
        if (instance.image) stop();
    };
};

const observeSizingErrors = (cropper: Cropper, clearAppliedImage: () => void): void => {
    const instance = cropper as CropperInstance;
    const start = instance.start.bind(instance);
    // Cropper.js 1.7.0 handles clone errors but only listens for load during sizing.
    instance.start = () => {
        start();
        const { sizingImage, image } = instance;
        if (!sizingImage) return;
        sizingImage.onerror = error => {
            if (instance.sizing && instance.sizingImage === sizingImage) {
                instance.uncreate();
                removeSizingImages(instance, sizingImage, image);
                clearAppliedImage();
                instance.element.dispatchEvent(
                    new CustomEvent("error", { detail: error, bubbles: true, cancelable: true })
                );
            }
        };
    };
    // The constructor can bind the original start handler before this observer is installed.
    if (instance.image?.onload) {
        instance.image.onload = instance.start;
    }
};

type CropperInstance = CropperWithOptions & {
    ready?: boolean;
    disabled?: boolean;
    element: HTMLImageElement;
    sizing: boolean;
    imageData?: Cropper.ImageData;
    sizingImage?: HTMLImageElement;
    image?: HTMLImageElement | null;
    pointers: Record<number, unknown>;
    action: string;
    cropped: boolean;
    cropping: boolean;
    dragBox: HTMLElement;
    cropBoxDragStartData: Cropper.CropBoxData | null;
    cropBoxDragStartAction: string;
    start(): void;
    stop(): void;
    uncreate(): void;
};

const removeSizingImages = (
    instance: CropperInstance,
    sizingImage?: HTMLImageElement,
    image?: HTMLImageElement | null
): void => {
    if (sizingImage) {
        sizingImage.onerror = null;
        sizingImage.remove();
    }
    image?.remove();
    if (instance.image === image) {
        instance.image = null;
    }
};

const cancelSizing = <T>(cropper: Cropper, cancel: () => T): T => {
    // Cropper.js 1.7.0 clears the sizing callback without removing either image.
    const instance = cropper as CropperInstance;
    const { sizing, sizingImage, image } = instance;
    try {
        return cancel();
    } finally {
        if (sizing) removeSizingImages(instance, sizingImage, image);
    }
};

const resolveImageUrl = (document: Document, url: string): string => {
    const link = document.createElement("a");
    link.href = url;
    return link.href;
};

const NativeDOMCropper = DOMCropper as unknown as new (
    element: HTMLImageElement,
    options: Cropper.Options
) => CropperInstance & {
    url: string;
    reloading?: boolean;
    clone(): void;
    read(buffer: ArrayBuffer): void;
    load(url: string): void;
};

class ImageCropper extends NativeDOMCropper {
    // Cropper calls load() from its constructor.
    declare private originalLoad: HTMLImageElement | undefined;
    declare private cancelOrientation: (() => void) | undefined;

    override disable(): this {
        if (this.ready && !this.disabled) cancelGesture(this);
        return super.disable();
    }

    override load(url: string): void {
        const { element, options } = this;
        const { checkOrientation } = options;
        if (!checkOrientation || (!options.rotatable && !options.scalable)) {
            super.load(url);
            return;
        }

        const { ownerDocument } = element;
        const resolvedUrl = url.startsWith("data:") ? url : resolveImageUrl(ownerDocument, url);
        if (exceedsInlineJpegLimit(resolvedUrl)) {
            options.checkOrientation = false;
            try {
                super.load(resolvedUrl);
            } finally {
                options.checkOrientation = checkOrientation;
            }
            return;
        }

        if (resolvedUrl.startsWith("data:")) {
            super.load(resolvedUrl);
            return;
        }

        if (this.image) this.stop();
        element.addEventListener("error", options.error as EventListener, { once: true });
        // Use a separate image so a pending event from an earlier URL cannot authorize this load.
        const original = ownerDocument.createElement("img");
        original.crossOrigin = element.crossOrigin;
        original.referrerPolicy = element.referrerPolicy;
        this.originalLoad = original;
        original.onload = () => {
            this.cancelOriginalLoad();
            try {
                this.loadOrientation(resolvedUrl);
            } catch (error) {
                this.uncreate();
                reportCropperError(element, options, error);
            }
        };
        original.onerror = event => {
            this.cancelOriginalLoad();
            reportCropperError(element, options, event);
        };
        original.src = resolvedUrl;
    }

    override uncreate(): void {
        this.cancelOriginalLoad();
        if (this.cancelOrientation) {
            this.cancelOrientation();
            this.cancelOrientation = undefined;
            this.reloading = false;
        }
        super.uncreate();
    }

    private loadOrientation(url: string): void {
        const { element, options } = this;
        const requestUrl = new URL(url);
        if (
            options.checkCrossOrigin &&
            element.crossOrigin &&
            (requestUrl.protocol === "http:" || requestUrl.protocol === "https:") &&
            requestUrl.origin !== element.ownerDocument.location?.origin
        ) {
            requestUrl.search += `${requestUrl.search ? "&" : "?"}timestamp=${Date.now()}`;
        }

        this.url = url;
        const imageData = {} as Cropper.ImageData;
        this.imageData = imageData;
        if (typeof AbortController !== "function") {
            this.clone();
            return;
        }
        this.cancelOrientation = requestOrientation(
            requestUrl.href,
            element.crossOrigin === "use-credentials" ? "include" : "same-origin",
            buffer => {
                this.cancelOrientation = undefined;
                this.reloading = false;
                try {
                    if (buffer) this.read(buffer);
                    else {
                        if (buffer === null) {
                            if (options.rotatable) imageData.rotate = 0;
                            if (options.scalable) Object.assign(imageData, { scaleX: 1, scaleY: 1 });
                        }
                        this.clone();
                    }
                } catch (error) {
                    this.uncreate();
                    reportCropperError(element, options, error);
                }
            }
        );
        this.reloading = true;
    }

    private cancelOriginalLoad(): void {
        const original = this.originalLoad;
        if (!original) return;
        this.originalLoad = undefined;
        original.onload = null;
        original.onerror = null;
        original.removeAttribute("src");
    }
}
