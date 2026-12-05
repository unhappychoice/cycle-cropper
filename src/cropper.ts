import Cropper from "cropperjs";
import { boundOrientationRequest } from "./orientation";

export const createCropper = (element: HTMLImageElement, options: Cropper.Options, initialImage?: string) => {
    const { error } = options;
    let appliedImage = initialImage;
    let pendingImages: string[] | undefined;

    const applyImage = (image: string): void => {
        appliedImage = replaceImage(cropper, image, appliedImage);
    };

    const cropperOptions: Cropper.Options = {
        ...options,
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
            cropper.replace(url);
            boundOrientationRequest(cropper);
        });
        return url;
    } catch {
        return undefined;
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
