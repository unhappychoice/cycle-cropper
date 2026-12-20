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

    const { width, height } = crop;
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
        drawSelection(context, element, image, crop, scale);
        if (options.borderRadius) {
            applyRoundedMask(context, outputWidth, outputHeight, options.borderRadius, outputWidth / cropBoxWidth);
        }
    }
    return canvas;
};

const drawSelection = (
    context: CanvasRenderingContext2D,
    element: HTMLImageElement,
    image: Cropper.ImageData,
    crop: Cropper.Data,
    scale: number
): void => {
    const { scaleX = 1, scaleY = 1 } = image;
    const x = canvasInteger(crop.x);
    const y = canvasInteger(crop.y);
    const sourceWidth = canvasInteger(crop.width);
    const sourceHeight = canvasInteger(crop.height);
    const drawWidth = canvasInteger(crop.width * scale);
    const drawHeight = canvasInteger(crop.height * scale);
    const flipped = scaleX === -1 || scaleY === -1;
    if (flipped) {
        context.save();
        context.translate(scaleX === -1 ? drawWidth : 0, scaleY === -1 ? drawHeight : 0);
        context.scale(scaleX, scaleY);
    }
    context.drawImage(
        element,
        scaleX === -1 ? image.naturalWidth - x - sourceWidth : x,
        scaleY === -1 ? image.naturalHeight - y - sourceHeight : y,
        sourceWidth,
        sourceHeight,
        0,
        0,
        drawWidth,
        drawHeight
    );
    if (flipped) context.restore();
};

const isDirectCrop = (source: Cropper.CanvasData, image: Cropper.ImageData, crop: Cropper.Data): boolean => {
    const { naturalWidth, naturalHeight, rotate = 0, scaleX = 1, scaleY = 1 } = image;
    const { x, y, width, height } = crop;
    return (
        rotate === 0 &&
        Math.abs(scaleX) === 1 &&
        Math.abs(scaleY) === 1 &&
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
