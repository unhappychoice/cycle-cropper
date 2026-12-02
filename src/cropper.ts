import Cropper from "cropperjs";

export const replaceImage = (cropper: Cropper, url: string): void => {
    const { disabled } = cropper as Cropper & { disabled?: boolean };
    if (url && !disabled) {
        cancelSizing(cropper, () => cropper.replace(url));
    } else {
        cropper.replace(url);
    }
};

export const destroyCropper = (cropper: Cropper): void => cancelSizing(cropper, () => cropper.destroy());

const cancelSizing = (cropper: Cropper, cancel: () => void): void => {
    // Cropper.js 1.7.0 clears the sizing callback without removing either image.
    const { sizing, sizingImage, image } = cropper as Cropper & {
        sizing?: boolean;
        sizingImage?: HTMLImageElement;
        image?: HTMLImageElement;
    };
    cancel();
    if (sizing) {
        sizingImage?.remove();
        image?.remove();
    }
};
