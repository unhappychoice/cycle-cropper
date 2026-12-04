import Cropper from "cropperjs";
import Stream from "xstream";
import flattenConcurrently from "xstream/extra/flattenConcurrently";
import sampleCombine from "xstream/extra/sampleCombine";
import { intent } from "./intent";
import { ExportResult, Sinks, Sources } from "./interfaces";
import { model, State } from "./model";
import { boundOrientationRequest } from "./orientation";
import { view } from "./view";

const MAX_PENDING_EXPORTS = 2;
const MAX_CANVAS_PIXELS = 8 * 1024 * 1024;

export const CropperComponent = (sources: Sources): Sinks & { dispose(): void } => {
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
    const exportCrop = createExporter();
    const exports$ = (sources.export$ || Stream.empty())
        .compose(sampleCombine(state$))
        .map(([, state]) => exportCrop(state.cropper));
    // Deliver results only to the subscription cycle that accepted each request.
    const exportResult$ = Stream.of(exports$).map(flattenConcurrently).flatten();

    if (sources.aspectRatio$) connectAspectRatio(cropper$, sources.aspectRatio$);

    const pendingReplacements: (() => void)[] = [];
    let replacementTask: ReturnType<typeof setTimeout> | undefined;
    // The mounted state keeps the cropper available after the image URL stream completes.
    const imageSubscription = Stream.combine(
        state$.filter((state): state is State & { cropper: Cropper } => state.cropper !== undefined),
        actions.onImageChanged$
    ).subscribe({
        next: ([{ cropper, isEmittingCrop }, image]) => {
            if (!isEmittingCrop && replacementTask === undefined) {
                replaceImage(cropper, image);
                return;
            }
            pendingReplacements.push(() => replaceImage(cropper, image));
            // Let Cropper.js finish its build and dispatch ready before replacing the image.
            if (replacementTask === undefined) {
                replacementTask = setTimeout(() => {
                    for (const replace of pendingReplacements) replace();
                    pendingReplacements.length = 0;
                    replacementTask = undefined;
                }, 0);
            }
        }
    });

    const dispose = () => {
        imageSubscription.unsubscribe();
        clearTimeout(replacementTask);
        pendingReplacements.length = 0;
    };

    return { DOM: vdom$, cropper$, crop$, cropEnd$, cropMove$, cropStart$, zoom$, exportResult$, dispose };
};

const connectAspectRatio = (cropper$: Stream<Cropper>, aspectRatio$: Stream<number>): void => {
    let cropper: (Cropper & { element: HTMLElement; ready: boolean }) | undefined;
    let pendingRatio: number | undefined;
    const applyRatio = () => {
        if (!cropper?.ready || pendingRatio === undefined) return;
        const ratio = pendingRatio;
        pendingRatio = undefined;
        cropper.setAspectRatio(ratio);
    };

    aspectRatio$.addListener({
        next: ratio => {
            pendingRatio = ratio;
            applyRatio();
        }
    });
    cropper$.take(1).addListener({
        next: instance => {
            cropper = instance as Cropper & { element: HTMLElement; ready: boolean };
            cropper.element.addEventListener("ready", applyRatio);
            applyRatio();
        }
    });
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
        if (url && !disabled) boundOrientationRequest(cropper);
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

const fitsPixelBudget = (width: number, height: number): boolean =>
    width >= 0 &&
    height >= 0 &&
    width <= MAX_CANVAS_PIXELS &&
    height <= MAX_CANVAS_PIXELS &&
    Math.ceil(width) * Math.ceil(height) <= MAX_CANVAS_PIXELS;

const createExporter = () => {
    let pending = 0;
    const finish = (result: ExportResult) => {
        pending--;
        return result;
    };
    return (cropper?: Cropper): Stream<ExportResult> => {
        if (pending >= MAX_PENDING_EXPORTS) {
            return Stream.of<ExportResult>({ ok: false, reason: "busy" });
        }
        pending++;
        return Stream.fromPromise(
            encodeCrop(cropper).then(finish, () => finish({ ok: false, reason: "encoding-failed" }))
        );
    };
};

const encodeCrop = (cropper?: Cropper): Promise<ExportResult> =>
    new Promise<ExportResult>(resolve => {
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
        canvas.toBlob(
            blob => resolve(blob ? { ok: true, blob } : { ok: false, reason: "encoding-failed" }),
            "image/png"
        );
    });
