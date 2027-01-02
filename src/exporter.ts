import Stream from "xstream";
import { isReplacementReady } from "./cropper";
import type { CropperRuntime } from "./cropper-runtime";
import { cropOutputSize, drawCrop, NaturalSize } from "./draw-crop";
import type { ExportResult } from "./interfaces";

const MAX_PENDING_EXPORTS = 2;
const MAX_CANVAS_PIXELS = 8 * 1024 * 1024;

export const createExporter = () => {
    let pending = 0;
    return (cropper?: CropperRuntime): Stream<ExportResult> => {
        if (pending >= MAX_PENDING_EXPORTS) {
            return Stream.of<ExportResult>({ ok: false, reason: "busy" });
        }
        pending++;
        return Stream.fromPromise(
            new Promise<ExportResult>(resolve => {
                let finished = false;
                const finish = (result: ExportResult) => {
                    if (finished) return;
                    finished = true;
                    pending--;
                    resolve(result);
                };
                try {
                    encodeCrop(cropper, finish);
                } catch {
                    finish({ ok: false, reason: "encoding-failed" });
                }
            })
        );
    };
};

const hasNaturalSize = (data: Partial<NaturalSize> | undefined): data is NaturalSize =>
    data?.naturalWidth !== undefined && data.naturalHeight !== undefined;

const encodeCrop = (cropper: CropperRuntime | undefined, finish: (result: ExportResult) => void): void => {
    const source = cropper?.getCanvasData();
    if (!cropper || !hasNaturalSize(source) || !isReplacementReady(cropper)) {
        finish({ ok: false, reason: "not-ready" });
        return;
    }
    const { width = 0, height = 0 } = cropper.getCropBoxData();
    if (!(width > 0 && height > 0)) {
        finish({ ok: false, reason: "no-crop" });
        return;
    }
    const image = cropper.getImageData();
    if (!hasNaturalSize(image)) {
        finish({ ok: false, reason: "not-ready" });
        return;
    }
    const crop = cropper.getData();
    const output = cropOutputSize(source, crop);
    if (
        !fitsPixelBudget(image.naturalWidth, image.naturalHeight) ||
        !fitsPixelBudget(source.naturalWidth, source.naturalHeight) ||
        !fitsPixelBudget(crop.width, crop.height) ||
        !fitsPixelBudget(output.outputWidth, output.outputHeight)
    ) {
        finish({ ok: false, reason: "pixel-budget-exceeded" });
        return;
    }
    const canvas = drawCrop(cropper, source, image, crop, width, output) ?? cropper.getCroppedCanvas();
    if (!canvas) {
        finish({ ok: false, reason: "not-ready" });
        return;
    }
    canvas.toBlob(blob => finish(blob ? { ok: true, blob } : { ok: false, reason: "encoding-failed" }), "image/png");
};

const fitsPixelBudget = (width: number, height: number): boolean =>
    width >= 0 &&
    height >= 0 &&
    width <= MAX_CANVAS_PIXELS &&
    height <= MAX_CANVAS_PIXELS &&
    Math.ceil(width) * Math.ceil(height) <= MAX_CANVAS_PIXELS;
