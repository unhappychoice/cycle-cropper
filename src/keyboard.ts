import Cropper from "cropperjs";

type KeyboardCropper = Cropper & { cropped: boolean; options: Cropper.Options };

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
    const box = cropper.getCropBoxData();
    event.preventDefault();
    cropper.setCropBoxData(
        event.shiftKey ? resizeBox(box, x, y) : { left: box.left + x * STEP, top: box.top + y * STEP }
    );
};

// Setting one dimension lets Cropper.js derive the other for a fixed aspect ratio.
const resizeBox = ({ width, height }: Cropper.CropBoxData, x: number, y: number): Partial<Cropper.CropBoxData> =>
    x
        ? { width: Math.max(Math.min(1, width), width + x * STEP) }
        : { height: Math.max(Math.min(1, height), height + y * STEP) };
