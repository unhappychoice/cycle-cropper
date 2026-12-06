import Cropper from "cropperjs";

const orientationTimeoutMs = 3000;
const orientationMaxBytes = 8 * 1024 * 1024;

export const boundOrientationRequest = (cropper: Cropper): void => {
    const { xhr } = cropper as Cropper & { xhr?: XMLHttpRequest | null };
    if (!xhr) return;

    // Cropper.js clones on abort and removes that handler when replacing or destroying an image.
    const deadline = setTimeout(() => xhr.abort(), orientationTimeoutMs);
    const onprogress = xhr.onprogress;
    xhr.onprogress = event => {
        if (event.loaded > orientationMaxBytes) {
            // A final progress event can be followed by load even after abort().
            xhr.onload = null;
            xhr.abort();
        } else {
            onprogress?.call(xhr, event);
        }
    };
    const onloadend = xhr.onloadend;
    xhr.onloadend = event => {
        clearTimeout(deadline);
        onloadend?.call(xhr, event);
    };
};
