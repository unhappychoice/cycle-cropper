import Cropper from "cropperjs";
import type { CropperRuntime } from "./cropper-runtime";
import { applyRoundedMask } from "./rounded-mask";

type CropperImage = Pick<CropperRuntime, "image" | "options">;

export const drawCrop = (
    cropper: CropperImage,
    source: Cropper.CanvasData,
    image: Cropper.ImageData,
    crop: Cropper.Data,
    cropBoxWidth: number
): HTMLCanvasElement | undefined => {
    const { image: element, options } = cropper;
    if (!element || !isDirectCrop(source, image, crop)) return;

    const { x, y, width, height } = crop;
    const aspectRatio = width / height;
    const outputWidth = Math.min(width, height * aspectRatio);
    const outputHeight = outputWidth < height * aspectRatio ? width / aspectRatio : height;
    const scale = outputWidth / width;
    const canvas = element.ownerDocument.createElement("canvas");
    canvas.width = canvasInteger(outputWidth);
    canvas.height = canvasInteger(outputHeight);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not create a 2D canvas context");
    if (canvas.width && canvas.height) {
        context.drawImage(
            element,
            canvasInteger(x),
            canvasInteger(y),
            canvasInteger(width),
            canvasInteger(height),
            0,
            0,
            canvasInteger(width * scale),
            canvasInteger(height * scale)
        );
        if (options.borderRadius) {
            applyRoundedMask(context, outputWidth, outputHeight, options.borderRadius, outputWidth / cropBoxWidth);
        }
    }
    return canvas;
};

const isDirectCrop = (source: Cropper.CanvasData, image: Cropper.ImageData, crop: Cropper.Data): boolean => {
    const { naturalWidth, naturalHeight, rotate = 0, scaleX = 1, scaleY = 1 } = image;
    const { x, y, width, height } = crop;
    return (
        rotate === 0 &&
        scaleX === 1 &&
        scaleY === 1 &&
        source.naturalWidth === naturalWidth &&
        source.naturalHeight === naturalHeight &&
        // Cropper.js centers its source draw at a half pixel for odd image dimensions.
        naturalWidth % 2 === 0 &&
        naturalHeight % 2 === 0 &&
        x >= 0 &&
        y >= 0 &&
        width > 0 &&
        height > 0 &&
        x + width <= naturalWidth &&
        y + height <= naturalHeight
    );
};

// Match Cropper.js 1.7's default canvas dimensions and drawImage rounding.
const canvasInteger = (value: number): number =>
    Math.floor(/\.\d*(?:0|9){12}\d*$/.test(String(value)) ? Math.round(value * 1e11) / 1e11 : value);
