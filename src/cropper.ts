import Cropper from "cropperjs";
import { boundOrientationRequest } from "./orientation";

export const createCropper = (element: HTMLImageElement, options: Cropper.Options) => {
    const { error } = options;
    let pendingImages: string[] | undefined;

    const cropper = new Cropper(element, {
        ...options,
        error:
            typeof error === "function"
                ? function (this: HTMLImageElement, event) {
                      if (!pendingImages) {
                          const images: string[] = [];
                          pendingImages = images;
                          // Cropper stops the failed load after dispatching the error event.
                          queueMicrotask(() => {
                              pendingImages = undefined;
                              images.forEach(image => replaceImage(cropper, image));
                          });
                      }
                      error.call(this, event);
                  }
                : error
    });

    boundOrientationRequest(cropper);
    return {
        cropper,
        replaceImage: (image: string | undefined) => {
            if (image === undefined) {
                if (pendingImages) pendingImages.length = 0;
            } else if (pendingImages) {
                pendingImages.push(image);
            } else {
                replaceImage(cropper, image);
            }
        }
    };
};

export const destroyCropper = (cropper: Cropper): void => cancelSizing(cropper, () => cropper.destroy());

const replaceImage = (cropper: Cropper, url: string): void => {
    const { disabled } = cropper as Cropper & { disabled?: boolean };
    try {
        if (url && !disabled) {
            cancelSizing(cropper, () => {
                cropper.replace(url);
                boundOrientationRequest(cropper);
            });
        } else {
            cropper.replace(url);
        }
    } catch {
        // Keep listening for image selections after a failed replacement.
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
