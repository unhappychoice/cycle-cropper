import Cropper from "cropperjs";
import { boundOrientationRequest, exceedsInlineJpegLimit } from "./orientation";

type CropperWithOptions = Cropper & { options: Cropper.Options };

export const createCropper = (element: HTMLImageElement, options: Cropper.Options, initialImage?: string) => {
    const { checkOrientation, error } = options;
    const skipOrientation = checkOrientation && exceedsInlineJpegLimit(element.src || "");
    let appliedImage = initialImage;
    let pendingImages: string[] | undefined;

    const applyImage = (image: string): void => {
        appliedImage = replaceImage(cropper, image, appliedImage);
    };

    const cropperOptions: Cropper.Options = {
        ...options,
        checkOrientation: skipOrientation ? false : checkOrientation,
        error(this: HTMLImageElement, event) {
            appliedImage = undefined;
            if (!pendingImages) {
                const images: string[] = [];
                pendingImages = images;
                // Cropper stops the failed load after dispatching the error event.
                queueMicrotask(() => {
                    pendingImages = undefined;
                    images.forEach(applyImage);
                });
            }
            if (typeof error === "function") error.call(this, event);
        }
    };

    let cropper: Cropper;
    try {
        cropper = new Cropper(element, cropperOptions);
    } catch (error) {
        // Cropper attaches itself before loading the initial image.
        const partial = (element as HTMLImageElement & { cropper?: Cropper }).cropper;
        if (!partial) throw error;
        destroyCropper(partial);
        element.removeAttribute("src");
        appliedImage = undefined;
        cropper = new Cropper(element, cropperOptions);
    }

    if (skipOrientation) (cropper as CropperWithOptions).options.checkOrientation = checkOrientation;
    observeSizingErrors(cropper, () => {
        appliedImage = undefined;
    });
    boundOrientationRequest(cropper);
    return {
        cropper,
        destroy: () => {
            if (pendingImages) queueMicrotask(() => destroyCropper(cropper));
            else destroyCropper(cropper);
        },
        replaceImage: (image: string | undefined) => {
            if (image === undefined) {
                if (pendingImages) pendingImages.length = 0;
            } else if (pendingImages) {
                pendingImages.push(image);
            } else {
                applyImage(image);
            }
        }
    };
};

const destroyCropper = (cropper: Cropper): void => cancelSizing(cropper, () => cropper.destroy());

const replaceImage = (cropper: Cropper, url: string, appliedImage: string | undefined): string | undefined => {
    const { disabled } = cropper as Cropper & { disabled?: boolean };
    if (!url || disabled || appliedImage === url) return appliedImage;

    try {
        cancelSizing(cropper, () => {
            replaceWithOrientationLimit(cropper, url);
            boundOrientationRequest(cropper);
        });
        return url;
    } catch {
        return undefined;
    }
};

const replaceWithOrientationLimit = (cropper: Cropper, url: string): void => {
    const { options } = cropper as CropperWithOptions;
    const { checkOrientation } = options;
    if (!checkOrientation || !exceedsInlineJpegLimit(url)) {
        cropper.replace(url);
        return;
    }

    options.checkOrientation = false;
    try {
        cropper.replace(url);
    } finally {
        options.checkOrientation = checkOrientation;
    }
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

type CropperInstance = Cropper & {
    element: HTMLImageElement;
    sizing: boolean;
    sizingImage?: HTMLImageElement;
    image?: HTMLImageElement | null;
    start(): void;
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

const cancelSizing = (cropper: Cropper, cancel: () => void): void => {
    // Cropper.js 1.7.0 clears the sizing callback without removing either image.
    const instance = cropper as CropperInstance;
    const { sizing, sizingImage, image } = instance;
    try {
        cancel();
    } finally {
        if (sizing) removeSizingImages(instance, sizingImage, image);
    }
};
