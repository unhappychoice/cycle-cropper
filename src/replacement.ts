import Cropper from "cropperjs";
import { boundOrientationRequest } from "./orientation";

export const replaceImage = (cropper: Cropper, url: string): void => {
    const instance = cropper as CropperInstance;
    const { sizing, sizingImage, image, disabled } = instance;
    try {
        cropper.replace(url);
        if (url && !disabled) boundOrientationRequest(cropper);
    } catch {
        // Keep listening for image selections after a failed replacement.
    } finally {
        if (sizing && sizingImage && url && !disabled) {
            removeSizingImages(instance, sizingImage, image);
        }
    }
};

export const observeSizingErrors = (cropper: Cropper): void => {
    const instance = cropper as CropperInstance;
    const start = instance.start.bind(instance);
    // Cropper.js 1.7.0 handles clone errors but only listens for load during sizing.
    instance.start = () => {
        start();
        const { sizingImage, image } = instance;
        sizingImage.onerror = error => {
            if (instance.sizing && instance.sizingImage === sizingImage) {
                instance.uncreate();
                removeSizingImages(instance, sizingImage, image);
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
    sizingImage: HTMLImageElement;
    image?: HTMLImageElement | null;
    disabled: boolean;
    start(): void;
    uncreate(): void;
};

const removeSizingImages = (
    instance: CropperInstance,
    sizingImage: HTMLImageElement,
    image?: HTMLImageElement | null
): void => {
    sizingImage.onerror = null;
    sizingImage.remove();
    image?.remove();
    if (instance.image === image) {
        instance.image = null;
    }
};
