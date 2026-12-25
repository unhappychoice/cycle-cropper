import Cropper from "cropperjs";
import type { CropperRuntime } from "./cropper-runtime";
import { applyRoundedMask } from "./rounded-mask";

export type NaturalSize = Pick<Cropper.CanvasData, "naturalWidth" | "naturalHeight">;
type CropImage = NaturalSize & Partial<Pick<Cropper.ImageData, "rotate" | "scaleX" | "scaleY">>;
type CropperImage = Pick<CropperRuntime, "image" | "options">;

export const drawCrop = (
    cropper: CropperImage,
    source: NaturalSize,
    image: CropImage,
    crop: Cropper.Data,
    cropBoxWidth: number
): HTMLCanvasElement | undefined => {
    const { image: element, options } = cropper;
    const { x, y, width, height } = crop;
    if (!element || !(width > 0 && height > 0) || !Number.isFinite(x) || !Number.isFinite(y)) return;

    const outside = x <= -width || y <= -height || x >= source.naturalWidth || y >= source.naturalHeight;
    if (!outside && !isDirectCrop(source, image)) return;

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
        // Match Cropper.js's zero-size draw so the browser applies the same origin checks.
        if (outside) context.drawImage(element, 0, 0, 0, 0);
        else drawSelection(context, element, image, crop, scale);
        if (!outside && options.borderRadius) {
            applyRoundedMask(context, outputWidth, outputHeight, options.borderRadius, outputWidth / cropBoxWidth);
        }
    }
    return canvas;
};

const drawSelection = (
    context: CanvasRenderingContext2D,
    element: HTMLImageElement,
    image: CropImage,
    crop: Cropper.Data,
    scale: number
): void => {
    const { rotate = 0, scaleX = 1, scaleY = 1 } = image;
    const angle = ((rotate % 360) + 360) % 360;
    const swap = angle === 90 || angle === 270;
    // Direction of each original image axis after flipping and rotating.
    const directionX = angle === 180 || angle === 270 ? -scaleX : scaleX;
    const directionY = angle === 90 || angle === 180 ? -scaleY : scaleY;
    const x = cropAxis(swap ? crop.y : crop.x, swap ? crop.height : crop.width, image.naturalWidth, directionX, scale);
    const y = cropAxis(swap ? crop.x : crop.y, swap ? crop.width : crop.height, image.naturalHeight, directionY, scale);
    if (!x.size || !y.size) return;
    const transformed = swap || x.offset !== 0 || y.offset !== 0;
    if (transformed) {
        context.save();
        if (swap) context.transform(0, 1, 1, 0, 0, 0);
        context.translate(x.offset, y.offset);
        context.scale(directionX, directionY);
    }
    context.drawImage(element, x.start, y.start, x.size, y.size, 0, 0, x.drawSize, y.drawSize);
    if (transformed) context.restore();
};

const cropAxis = (position: number, length: number, extent: number, direction: number, scale: number) => {
    const origin = Math.max(0, position);
    const start = canvasInteger(origin);
    const available = Math.min(length, extent - origin);
    // Cropper.js rounds leading padding separately before the output canvas clips the draw.
    const padding = canvasInteger(Math.max(0, -position) * scale);
    const visible = canvasInteger(length * scale) - padding;
    const size = Math.min(canvasInteger(available), visible);
    const drawSize = Math.min(canvasInteger(available * scale), visible);
    return {
        start: direction === -1 ? extent - start - size : start,
        size,
        drawSize,
        offset: padding + (direction === -1 ? drawSize : 0)
    };
};

const isDirectCrop = (source: NaturalSize, image: CropImage): boolean => {
    const { naturalWidth, naturalHeight, rotate = 0, scaleX = 1, scaleY = 1 } = image;
    const swap = Math.abs(rotate % 180) === 90;
    return (
        rotate % 90 === 0 &&
        Math.abs(scaleX) === 1 &&
        Math.abs(scaleY) === 1 &&
        source.naturalWidth === (swap ? naturalHeight : naturalWidth) &&
        source.naturalHeight === (swap ? naturalWidth : naturalHeight) &&
        // Cropper.js centers its source draw at a half pixel for odd image dimensions.
        naturalWidth % 2 === 0 &&
        naturalHeight % 2 === 0
    );
};

// Match Cropper.js 1.7's default canvas dimensions and drawImage rounding.
const canvasInteger = (value: number): number =>
    Math.floor(/\.\d*(?:0|9){12}\d*$/.test(String(value)) ? Math.round(value * 1e11) / 1e11 : value);
