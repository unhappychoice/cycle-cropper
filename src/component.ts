import Cropper from "cropperjs";
import Stream from "xstream";
import flattenConcurrently from "xstream/extra/flattenConcurrently";
import sampleCombine from "xstream/extra/sampleCombine";
import { intent } from "./intent";
import { ExportResult, Sinks, Sources } from "./interfaces";
import { model } from "./model";
import { view } from "./view";

export const CropperComponent = (sources: Sources): Sinks => {
    const actions = intent(sources);
    const state$ = model(actions);
    const vdom$ = view();

    const cropper$ = state$
        .map(state => state.cropper)
        .filter(cropper => cropper !== undefined)
        .remember();
    const crop$ = state$.map(state => state.crop$).flatten();
    const cropEnd$ = state$.map(state => state.cropEnd$).flatten();
    const cropMove$ = state$.map(state => state.cropMove$).flatten();
    const cropStart$ = state$.map(state => state.cropStart$).flatten();
    const zoom$ = state$.map(state => state.zoom$).flatten();
    const exports$ = (sources.export$ || Stream.empty())
        .compose(sampleCombine(state$))
        .map(([, state]) => exportCrop(state.cropper));
    // Give each subscription cycle its own set of pending encodes.
    const exportResult$ = Stream.of(exports$).map(flattenConcurrently).flatten();

    actions.onImageChanged$
        .compose(sampleCombine(state$))
        .addListener({ next: ([image, state]) => state.cropper && replaceImage(state.cropper, image) });

    return { DOM: vdom$, cropper$, crop$, cropEnd$, cropMove$, cropStart$, zoom$, exportResult$ };
};

const replaceImage = (cropper: Cropper, url: string): void => {
    // Cropper.js 1.7.0 clears the sizing callback without removing either image.
    const instance = cropper as Cropper & {
        sizing?: boolean;
        sizingImage?: HTMLImageElement;
        image?: HTMLImageElement | null;
        disabled?: boolean;
    };
    const { sizing, sizingImage, image, disabled } = instance;
    try {
        cropper.replace(url);
    } catch {
        // Keep listening for image selections after a failed replacement.
    } finally {
        if (sizing && url && !disabled) {
            sizingImage?.remove();
            image?.remove();
            // A failed load leaves Cropper pointing at the removed clone.
            if (instance.image === image) {
                instance.image = null;
            }
        }
    }
};

const MAX_CANVAS_PIXELS = 8 * 1024 * 1024;

const fitsPixelBudget = (width: number, height: number): boolean =>
    width >= 0 &&
    height >= 0 &&
    width <= MAX_CANVAS_PIXELS &&
    height <= MAX_CANVAS_PIXELS &&
    Math.ceil(width) * Math.ceil(height) <= MAX_CANVAS_PIXELS;

const exportCrop = (cropper?: Cropper): Stream<ExportResult> => {
    const encodingFailed: ExportResult = { ok: false, reason: "encoding-failed" };
    const result = new Promise<ExportResult>(resolve => {
        const source = cropper?.getCanvasData();
        if (!cropper || source?.naturalWidth === undefined) {
            resolve({ ok: false, reason: "not-ready" });
            return;
        }
        const image = cropper.getImageData();
        const crop = cropper.getData();
        if (
            !fitsPixelBudget(image.naturalWidth, image.naturalHeight) ||
            !fitsPixelBudget(source.naturalWidth, source.naturalHeight) ||
            !fitsPixelBudget(crop.width, crop.height)
        ) {
            resolve({ ok: false, reason: "pixel-budget-exceeded" });
            return;
        }
        const canvas = cropper.getCroppedCanvas();
        if (!canvas) {
            resolve({ ok: false, reason: "not-ready" });
            return;
        }
        canvas.toBlob(blob => resolve(blob ? { ok: true, blob } : encodingFailed), "image/png");
    });
    return Stream.fromPromise(result).replaceError(() => Stream.of<ExportResult>(encodingFailed));
};
