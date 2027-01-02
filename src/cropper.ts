import Cropper from "cropperjs";
import { cancelGesture, type CropperRuntime } from "./cropper-runtime";
import { cancelSizing, DOMCropper, reportCropperError } from "./dom-cropper";
import type { CropperInstance as PublicCropperInstance } from "./interfaces";
import type { CropperOptions } from "./options";
import { decodeInlineJpeg, exceedsInlineJpegLimit } from "./jpeg-url";
import { inlineOrientation, OrientationResult, requestOrientation } from "./orientation";

type CropperElement = HTMLImageElement & { cropper?: CropperRuntime };

const pendingReplacements = new WeakMap<CropperRuntime, () => void>();
const sameSizeReplacements = new WeakSet<CropperRuntime>();

export const isReplacementReady = (cropper: CropperRuntime): boolean =>
    !pendingReplacements.has(cropper) && (!sameSizeReplacements.has(cropper) || isCloneLoaded(cropper.image));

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
            if (destroyed || !replace) return;
            try {
                replace();
            } catch (error) {
                reportCropperError(element, cropperOptions, error);
            }
        });
    };

    const applyImage = (image: string): void => {
        if (!image || cropper.disabled) return;
        withReplacementUrl(cropper, image, resolvedUrl => {
            if (appliedImage !== resolvedUrl) cropper.replace(image);
        });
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
            handlingLoadError = true;
            scheduleReplacement();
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
    serializeZoomTransforms(cropper);
    guardGetData(cropper);
    const replace = cropper.replace;
    cropper.replace = function replaceImage(url, hasSameSize) {
        if (destroyed) return this;
        if (!url || this.disabled) return replace.call(this, url, hasSameSize);
        if (handlingLoadError || isEmittingEvent?.()) {
            pendingReplacements.set(cropper, () => replaceImage.call(this, url, hasSameSize));
            scheduleReplacement();
            return this;
        }

        return withReplacementUrl(cropper, url, resolvedUrl => {
            pendingReplacements.delete(cropper);
            stopObservingReplacement?.();
            stopObservingReplacement = undefined;
            initialLoadReplaced = true;
            appliedImage = undefined;
            reportedLoadError = false;
            const image = hasSameSize && this.ready ? this.image : undefined;
            const replaceInPlace = !!image;
            if (replaceInPlace) {
                (this as DOMCropper).prepareReplacement(image, resolvedUrl);
                // Cropper leaves this listener behind after a successful load.
                element.removeEventListener("error", cropperOptions.error);
                sameSizeReplacements.add(this);
            } else {
                sameSizeReplacements.delete(this);
            }
            const result = replaceInPlace ? replace.call(this, url, hasSameSize) : reloadImage(this, replace, url);
            // Cropper clears data in replace() before the asynchronous load builds the crop box.
            if (!replaceInPlace && resolvedUrl === initialImageUrl && initialData) this.options.data = initialData;
            appliedImage = resolvedUrl;
            if (image) stopObservingReplacement = observeReplacement(this, image);
            return result;
        });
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

// While a replacement is pending, the clone can still expose the previous image.
const isCloneLoaded = (image: CropperRuntime["image"]): boolean =>
    !!image?.complete && image.currentSrc === image.src && image.naturalWidth > 0;

const observeReplacement = (cropper: CropperRuntime, image: HTMLImageElement): (() => void) => {
    const cleanup = () => {
        image.removeEventListener("load", loaded);
        image.removeEventListener("error", failed);
    };
    const loaded = () => {
        if (cropper.image !== image || !isCloneLoaded(image)) return;
        sameSizeReplacements.delete(cropper);
        cleanup();
    };
    const failed = (event: Event) => {
        // A queued error from an earlier request can arrive while the new image is loading.
        if (!image.complete || image.naturalWidth > 0) return;
        cleanup();
        reportCropperError(cropper.element, cropper.options, event);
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

const serializeZoomTransforms = (cropper: CropperRuntime): void => {
    const { zoom } = cropper.options;
    let delivering = false;
    let pending: (() => void)[] | undefined;
    cropper.options.zoom = function (event) {
        const previous = delivering;
        delivering = true;
        try {
            zoom?.call(this, event);
        } finally {
            delivering = previous;
        }
    };

    // Cropper.js computes dimensions before dispatching zoom and commits them on return.
    const finishZoom = <Args extends unknown[], Result>(method: (...args: Args) => Result) =>
        function (this: CropperRuntime, ...args: Args): Result {
            if (pending) return method.apply(this, args);
            const transforms: (() => void)[] = [];
            pending = transforms;
            try {
                return method.apply(this, args);
            } finally {
                pending = undefined;
                transforms.forEach(apply => apply());
            }
        };
    const transform = <Args extends unknown[]>(method: (...args: Args) => CropperRuntime) =>
        function (this: CropperRuntime, ...args: Args): CropperRuntime {
            if (!this.ready || this.disabled) return this;
            if (!delivering || !pending) return method.apply(this, args);
            pending.push(() => {
                if (this.ready) method.apply(this, args);
            });
            return this;
        };

    cropper.zoom = finishZoom(whenReady(cropper.zoom));
    cropper.zoomTo = finishZoom(cropper.zoomTo);
    // Wheel and pinch gestures bypass the public zoom methods in Cropper.js 1.7.0.
    cropper.wheel = finishZoom(cropper.wheel);
    cropper.change = finishZoom(cropper.change);
    cropper.rotate = transform(cropper.rotate);
    cropper.rotateTo = transform(cropper.rotateTo);
    cropper.scale = transform(cropper.scale);
    cropper.scaleX = transform(cropper.scaleX);
    cropper.scaleY = transform(cropper.scaleY);
    cropper.setData = transform(cropper.setData);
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

const resolveImageUrl = (document: Document, url: string): string => {
    if (!document || url.startsWith("data:")) return url;
    const link = document.createElement("a");
    link.href = url;
    return link.href;
};

const replacementUrls = new WeakMap<CropperRuntime, { url: string; resolvedUrl: string }>();

// Cropper.js synchronously passes the original replace() argument to load().
const withReplacementUrl = <T>(cropper: CropperRuntime, url: string, run: (resolvedUrl: string) => T): T => {
    const previous = replacementUrls.get(cropper);
    if (previous?.url === url) return run(previous.resolvedUrl);
    const resolvedUrl = resolveImageUrl(cropper.element.ownerDocument, url);
    replacementUrls.set(cropper, { url, resolvedUrl });
    try {
        return run(resolvedUrl);
    } finally {
        if (previous) replacementUrls.set(cropper, previous);
        else replacementUrls.delete(cropper);
    }
};

class ImageCropper extends DOMCropper {
    // Cropper calls load() from its constructor.
    declare private originalLoad: HTMLImageElement | undefined;
    declare private cancelOrientation: (() => void) | undefined;

    override zoomTo(ratio: number, pivot?: { x: number; y: number }): this {
        // Cropper.js divides by the previous canvas dimensions when zooming around a pivot.
        return this.ready && ratio > 0 ? super.zoomTo(ratio, pivot) : this;
    }

    override disable(): this {
        if (this.ready && !this.disabled) cancelGesture(this);
        return super.disable();
    }

    override load(url: string): void {
        const { element, options } = this;
        const { checkOrientation } = options;
        const { ownerDocument } = element;
        const replacement = replacementUrls.get(this);
        const resolvedUrl = replacement?.url === url ? replacement.resolvedUrl : resolveImageUrl(ownerDocument, url);
        if (!checkOrientation || (!options.rotatable && !options.scalable)) {
            super.load(resolvedUrl);
            return;
        }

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
            const buffer = decodeInlineJpeg(resolvedUrl);
            if (!buffer) return super.load(resolvedUrl);
            this.url = resolvedUrl;
            this.imageData = {};
            this.read(buffer);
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
            this.runOrientationStep(() => this.loadOrientation(resolvedUrl));
        };
        original.onerror = event => {
            this.cancelOriginalLoad();
            reportCropperError(element, options, event);
        };
        original.src = resolvedUrl;
    }

    override read(buffer: ArrayBuffer): void {
        const bytes = new Uint8Array(buffer);
        if (!("toBase64" in bytes) || typeof bytes.toBase64 !== "function") return super.read(buffer);
        this.applyOrientation(inlineOrientation(bytes), this.imageData!);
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

    private runOrientationStep(step: () => void): void {
        try {
            step();
        } catch (error) {
            this.uncreate();
            reportCropperError(this.element, this.options, error);
        }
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
            result => {
                this.cancelOrientation = undefined;
                this.reloading = false;
                this.runOrientationStep(() => this.applyOrientation(result, imageData));
            }
        );
        this.reloading = true;
    }

    private applyOrientation(result: OrientationResult, imageData: Partial<Cropper.ImageData>): void {
        const { options } = this;
        if (result.kind === "corrected") this.url = result.url;
        if (result.kind !== "unavailable") {
            const { rotate, scaleX, scaleY } = result;
            if (options.rotatable) imageData.rotate = rotate;
            if (options.scalable) Object.assign(imageData, { scaleX, scaleY });
        }
        this.clone();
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
