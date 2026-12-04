import Cropper from "cropperjs";
import { boundOrientationRequest } from "./orientation";

export const replaceImage = (cropper: Cropper, url: string): void => {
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

export const destroyCropper = (cropper: Cropper): void => cancelSizing(cropper, () => cropper.destroy());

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
