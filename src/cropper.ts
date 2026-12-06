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

    const cropper = new Cropper(element, {
        ...options,
        checkOrientation: skipOrientation ? false : checkOrientation,
        error:
            typeof error === "function"
                ? function (this: HTMLImageElement, event) {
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
                      error.call(this, event);
                  }
                : error
    });

    if (skipOrientation) (cropper as CropperWithOptions).options.checkOrientation = checkOrientation;
    boundOrientationRequest(cropper);
    return {
        cropper,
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

export const destroyCropper = (cropper: Cropper): void => cancelSizing(cropper, () => cropper.destroy());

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

const cancelSizing = (cropper: Cropper, cancel: () => void): void => {
    // Cropper.js 1.7.0 clears the sizing callback without removing either image.
    const instance = cropper as Cropper & {
        sizing?: boolean;
        sizingImage?: HTMLImageElement;
        image?: HTMLImageElement | null;
    };
    const { sizing, sizingImage, image } = instance;
    try {
        cancel();
    } finally {
        if (sizing) {
            sizingImage?.remove();
            image?.remove();
            // A failed load can leave Cropper pointing at the removed clone.
            if (instance.image === image) {
                instance.image = null;
            }
        }
    }
};
