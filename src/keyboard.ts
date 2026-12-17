import Cropper from "cropperjs";
import type { CropperRuntime } from "./cropper-runtime";

type CropBox = CropperRuntime["cropBoxData"];
type KeyboardCropper = Pick<CropperRuntime, "cropped" | "options" | "cropBoxData" | "crop" | "setCropBoxData">;

const offsets = new Map<string, [number, number]>([
    ["ArrowLeft", [-1, 0]],
    ["ArrowRight", [1, 0]],
    ["ArrowUp", [0, -1]],
    ["ArrowDown", [0, 1]]
]);
const STEP = 10;

export const handleCropKey = (cropper: KeyboardCropper, event: KeyboardEvent): void => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
    if (!cropper.cropped) {
        if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            cropper.crop();
        }
        return;
    }

    const offset = offsets.get(event.key);
    if (!offset) return;
    if (event.shiftKey ? !cropper.options.cropBoxResizable : !cropper.options.cropBoxMovable) return;
    const [x, y] = offset;
    const box = cropper.cropBoxData;
    event.preventDefault();
    const change = event.shiftKey ? resizeBox(box, x, y) : { left: box.left + x * STEP, top: box.top + y * STEP };
    if (changesBox(box, change, cropper.options.aspectRatio)) cropper.setCropBoxData(change);
};

const changesBox = (box: CropBox, change: Partial<Cropper.CropBoxData>, aspectRatio?: number): boolean => {
    let { width, height } = box;
    if (change.width !== undefined && change.width !== width) {
        width = change.width;
        if (aspectRatio) height = width / aspectRatio;
    } else if (change.height !== undefined && change.height !== height) {
        height = change.height;
        if (aspectRatio) width = height * aspectRatio;
    }

    return (
        clamp(width, box.minWidth, box.maxWidth) !== box.width ||
        clamp(height, box.minHeight, box.maxHeight) !== box.height ||
        clamp(change.left ?? box.left, box.minLeft, box.maxLeft) !== box.left ||
        clamp(change.top ?? box.top, box.minTop, box.maxTop) !== box.top
    );
};

const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max);

// Setting one dimension lets Cropper.js derive the other for a fixed aspect ratio.
const resizeBox = ({ width, height }: Cropper.CropBoxData, x: number, y: number): Partial<Cropper.CropBoxData> =>
    x
        ? { width: Math.max(Math.min(1, width), width + x * STEP) }
        : { height: Math.max(Math.min(1, height), height + y * STEP) };
