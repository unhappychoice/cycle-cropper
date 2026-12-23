import Cropper from "cropperjs";
import type { CropperRuntime } from "./cropper-runtime";
import { DOMCropper, reportCropperError } from "./dom-cropper";
import type { CropperInstance as PublicCropperInstance } from "./interfaces";
import type { CropperOptions } from "./options";
import { correctedJpegUrl, exceedsInlineJpegLimit, requestOrientation } from "./orientation";

type CropperElement = HTMLImageElement & { cropper?: CropperRuntime };

const pendingReplacements = new WeakMap<CropperRuntime, () => void>();
const sameSizeReplacements = new WeakSet<CropperRuntime>();

export const isReplacementReady = (cropper: CropperRuntime): boolean => {
    if (pendingReplacements.has(cropper)) return false;
    if (!sameSizeReplacements.has(cropper)) return true;

    const { image } = cropper;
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
    const initialImageUrl = initialImage && resolveImageUrl(element.ownerDocument, initialImage);
    let appliedImage = initialImageUrl;
    let initialLoadReplaced = false;
    let reportedLoadError = false;
    let replacementScheduled = false;
    let handlingLoadError = false;
    let destroyed = false;
    let stopObservingReplacement: (() => void) | undefined;

    // Batch synchronous stream emissions and let Cropper finish its current callback.
    const scheduleReplacement = () => {
        if (replacementScheduled) return;
        replacementScheduled = true;
        queueMicrotask(() => {
            const replace = pendingReplacements.get(cropper);
            pendingReplacements.delete(cropper);
            replacementScheduled = false;
            handlingLoadError = false;
            if (!destroyed) replace?.();
        });
    };

    const applyImage = (image: string): void => {
        const { disabled } = cropper;
        if (!image || disabled || appliedImage === resolveImageUrl(element.ownerDocument, image)) return;

        try {
            cropper.replace(image);
        } catch (error) {
            reportCropperError(element, cropperOptions, error);
        }
    };

    const cropperOptions = {
        ...options,
        ready(this: HTMLImageElement, event) {
            if (appliedImage === initialImageUrl) initialData = undefined;
            ready?.call(this, event);
        },
        error(this: HTMLImageElement, event: Event) {
            if (reportedLoadError) return;
            reportedLoadError = true;
            appliedImage = undefined;
            // Cropper stops the failed load after dispatching the error event.
            handlingLoadError = true;
            scheduleReplacement();
            const failedImage = (event as CustomEvent<Event>).detail?.target;
            // Finish clone cleanup before the callback can dispose or remount the element.
            if (failedImage && failedImage === cropper.image && !sameSizeReplacements.has(cropper)) cropper.stop();
            if (typeof error === "function") error.call(this, event as Parameters<typeof error>[0]);
        }
    } satisfies Cropper.Options;

    let cropper: CropperRuntime;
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
        // Let the model finish mounting before the error callback can emit a fallback image.
        queueMicrotask(() => {
            if (!destroyed && !initialLoadReplaced) reportCropperError(element, cropperOptions, error);
        });
    }

    cropper.setCanvasData = whenReady(cropper.setCanvasData);
    cropper.move = whenReady(cropper.move);
    cropper.zoom = whenReady(cropper.zoom);
    cropper.zoomTo = whenReady(cropper.zoomTo);
    cropper.rotate = whenReady(cropper.rotate);
    cropper.scaleX = whenReady(cropper.scaleX);
    cropper.scaleY = whenReady(cropper.scaleY);
    makeStopIdempotent(cropper);
    observeSizingErrors(cropper, () => {
        appliedImage = undefined;
    });
    guardGetData(cropper);
    const replace = cropper.replace;
    cropper.replace = function replaceImage(url, hasSameSize) {
        if (destroyed) return this;
        if (!url || this.disabled) return replace.call(this, url, hasSameSize);
        if (handlingLoadError || isEmittingEvent?.()) {
            pendingReplacements.set(cropper, () => {
                try {
                    replaceImage.call(this, url, hasSameSize);
                } catch (error) {
                    reportCropperError(element, cropperOptions, error);
                }
            });
            scheduleReplacement();
            return this;
        }

        pendingReplacements.delete(cropper);
        stopObservingReplacement?.();
        stopObservingReplacement = undefined;
        initialLoadReplaced = true;
        appliedImage = undefined;
        reportedLoadError = false;
        const image = hasSameSize && this.ready ? this.image : undefined;
        const replaceInPlace = !!image;
        if (replaceInPlace) {
            (this as DOMCropper).updateReplacementReferrerPolicy(image);
            // Cropper leaves this listener behind after a successful load.
            element.removeEventListener("error", cropperOptions.error);
            sameSizeReplacements.add(this);
        } else {
            sameSizeReplacements.delete(this);
        }
        const resolvedUrl = resolveImageUrl(element.ownerDocument, url);
        const result = replaceInPlace ? replace.call(this, url, hasSameSize) : reloadImage(this, replace, url);
        // Cropper clears data in replace() before the asynchronous load builds the crop box.
        if (!replaceInPlace && resolvedUrl === initialImageUrl && initialData) this.options.data = initialData;
        appliedImage = resolvedUrl;
        if (image) stopObservingReplacement = observeReplacement(this, image, cropperOptions.error);
        return result;
    };

    const destroy = cropper.destroy;
    cropper.destroy = function () {
        if (destroyed) return this;
        destroyed = true;
        pendingReplacements.delete(cropper);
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
            if (destroyed || cropper.disabled) return;
            if (image === undefined) {
                pendingReplacements.delete(cropper);
                return;
            }
            pendingReplacements.set(cropper, () => applyImage(image));
            scheduleReplacement();
        }
    };
};

const observeReplacement = (cropper: CropperRuntime, image: HTMLImageElement, onError: EventListener): (() => void) => {
    const { element } = cropper;
    const cleanup = () => {
        image.removeEventListener("load", loaded);
        image.removeEventListener("error", failed);
    };
    const loaded = () => {
        if (cropper.image !== image || !isReplacementReady(cropper)) return;
        sameSizeReplacements.delete(cropper);
        cleanup();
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
const whenReady = <Args extends unknown[]>(method: (...args: Args) => CropperRuntime) =>
    function (this: CropperRuntime, ...args: Args): CropperRuntime {
        return this.ready ? method.apply(this, args) : this;
    };

const guardGetData = (cropper: CropperRuntime): void => {
    const getData = cropper.getData;
    const instance: Pick<PublicCropperInstance, "getData"> = cropper;
    instance.getData = function (this: CropperRuntime, rounded) {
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

const reloadImage = (cropper: CropperRuntime, replace: CropperRuntime["replace"], url: string): CropperRuntime => {
    cancelGesture(cropper);
    return cancelSizing(cropper, () => replace.call(cropper, url));
};

// Cropper.js skips pointer cleanup while disabled or unbound during replacement.
const cancelGesture = (cropper: CropperRuntime): void => {
    if (cropper.cropping) {
        cropper.dragBox.classList.toggle("cropper-modal", cropper.cropped && !!cropper.options.modal);
    }
    cropper.pointers = {};
    cropper.action = "";
    cropper.cropping = false;
    cropper.cropBoxDragStartData = null;
    cropper.cropBoxDragStartAction = "";
};

const makeStopIdempotent = (instance: CropperRuntime): void => {
    const stop = instance.stop.bind(instance);
    // The clone error handler also calls stop after dispatching the error event.
    instance.stop = () => {
        if (instance.image) stop();
    };
};

const observeSizingErrors = (instance: CropperRuntime, clearAppliedImage: () => void): void => {
    const start = instance.start.bind(instance);
    // Cropper.js 1.7.0 handles clone errors but only listens for load during sizing.
    instance.start = () => {
        start();
        const { sizingImage, image } = instance;
        if (!sizingImage) return;
        // Without a layout box, Cropper.js reads intrinsic dimensions from width and height.
        sizingImage.style.setProperty("display", "none", "important");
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

const removeSizingImages = (
    instance: CropperRuntime,
    sizingImage: CropperRuntime["sizingImage"],
    image: CropperRuntime["image"]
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

const cancelSizing = <T>(instance: CropperRuntime, cancel: () => T): T => {
    // Cropper.js 1.7.0 clears the sizing callback without removing either image.
    const { sizing, sizingImage, image } = instance;
    try {
        return cancel();
    } finally {
        if (sizing) removeSizingImages(instance, sizingImage, image);
    }
};

const resolveImageUrl = (document: Document, url: string): string => {
    if (!document || url.startsWith("data:")) return url;
    const link = document.createElement("a");
    link.href = url;
    return link.href;
};

// Match Cropper.js 1.7.0's rotation and reflection conventions.
const orientationTransforms: Record<number, [number, number, number]> = {
    2: [0, -1, 1],
    3: [-180, 1, 1],
    4: [0, 1, -1],
    5: [90, 1, -1],
    6: [90, 1, 1],
    7: [90, -1, 1],
    8: [-90, 1, 1]
};

class ImageCropper extends DOMCropper {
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
        const resolvedUrl = resolveImageUrl(ownerDocument, url);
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
        this.sized = false;
        delete this.imageData;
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
        const imageData: Partial<Cropper.ImageData> = {};
        this.imageData = imageData;
        if (typeof AbortController !== "function") {
            this.clone();
            return;
        }
        this.cancelOrientation = requestOrientation(
            requestUrl.href,
            {
                credentials: element.crossOrigin === "use-credentials" ? "include" : "same-origin",
                referrerPolicy: (element.referrerPolicy || "") as ReferrerPolicy
            },
            jpeg => {
                this.cancelOrientation = undefined;
                this.reloading = false;
                try {
                    if (jpeg) this.url = correctedJpegUrl(jpeg);
                    if (jpeg !== undefined) {
                        const [rotate, scaleX, scaleY] = orientationTransforms[jpeg?.orientation ?? 1] ?? [0, 1, 1];
                        if (options.rotatable) imageData.rotate = rotate;
                        if (options.scalable) Object.assign(imageData, { scaleX, scaleY });
                    }
                    this.clone();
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
