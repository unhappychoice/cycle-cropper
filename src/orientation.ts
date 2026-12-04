import Cropper from "cropperjs";

const orientationTimeoutMs = 3000;

export const boundOrientationRequest = (cropper: Cropper): void => {
    const { xhr } = cropper as Cropper & { xhr?: XMLHttpRequest | null };
    if (!xhr) return;

    // Cropper.js clones on abort and removes that handler when replacing or destroying an image.
    const deadline = setTimeout(() => xhr.abort(), orientationTimeoutMs);
    const onloadend = xhr.onloadend;
    xhr.onloadend = event => {
        clearTimeout(deadline);
        onloadend?.call(xhr, event);
    };
};
