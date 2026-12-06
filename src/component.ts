import Cropper from "cropperjs";
import Stream from "xstream";
import flattenConcurrently from "xstream/extra/flattenConcurrently";
import sampleCombine from "xstream/extra/sampleCombine";
import { drawCrop } from "./draw-crop";
import { intent } from "./intent";
import { ExportResult, Sinks, Sources } from "./interfaces";
import { model, State } from "./model";
import { view } from "./view";

const MAX_PENDING_EXPORTS = 2;
const MAX_CANVAS_PIXELS = 8 * 1024 * 1024;
let nextImageId = 0;

export const CropperComponent = (sources: Sources): Sinks & { dispose(): void } => {
    const imageSelector = `#cropper-image-${++nextImageId}`;
    const imageElement$ = Stream.never<HTMLImageElement | undefined>();
    const actions = intent(sources, imageElement$.startWith(undefined));
    const disposed$ = Stream.never<void>();
    const state$ = model(actions, disposed$.take(1));
    const vdom$ = view(imageSelector, element => imageElement$.shamefullySendNext(element));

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

    const disconnectAspectRatio = sources.aspectRatio$ && connectAspectRatio(state$, sources.aspectRatio$);
    state$.addListener({});

    const dispose = () => {
        disconnectAspectRatio?.();
        disposed$.shamefullySendNext();
    };

    return { DOM: vdom$, cropper$, crop$, cropEnd$, cropMove$, cropStart$, zoom$, exportResult$, dispose };
};

type MountedCropper = Cropper & { element: HTMLElement; ready: boolean; disabled: boolean };

const connectAspectRatio = (state$: Stream<State>, aspectRatio$: Stream<number>): (() => void) => {
    let cropper: MountedCropper | undefined;
    let latestRatio: number | undefined;
    let pendingRatio: number | undefined;
    const applyRatio = () => {
        if (!cropper?.ready || cropper.disabled || pendingRatio === undefined) return;
        const ratio = pendingRatio;
        pendingRatio = undefined;
        cropper.setAspectRatio(ratio);
    };
    const detach = () => cropper?.element.removeEventListener("ready", applyRatio);

    const ratioSubscription = aspectRatio$.subscribe({
        next: ratio => {
            latestRatio = ratio;
            pendingRatio = ratio;
            applyRatio();
        }
    });
    const mountSubscription = state$.subscribe({
        next: state => {
            detach();
            cropper = state.cropper as MountedCropper | undefined;
            pendingRatio = latestRatio;
            cropper?.element.addEventListener("ready", applyRatio);
            applyRatio();
        }
    });

    return () => {
        ratioSubscription.unsubscribe();
        mountSubscription.unsubscribe();
        detach();
        cropper = undefined;
    };
};

const fitsPixelBudget = (width: number, height: number): boolean =>
    width >= 0 &&
    height >= 0 &&
    width <= MAX_CANVAS_PIXELS &&
    height <= MAX_CANVAS_PIXELS &&
    Math.ceil(width) * Math.ceil(height) <= MAX_CANVAS_PIXELS;

const createExporter = () => {
    let pending = 0;
    return (cropper?: Cropper): Stream<ExportResult> => {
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

const encodeCrop = (cropper: Cropper | undefined, finish: (result: ExportResult) => void): void => {
    const source = cropper?.getCanvasData();
    if (!cropper || source?.naturalWidth === undefined) {
        finish({ ok: false, reason: "not-ready" });
        return;
    }
    const { width, height } = cropper.getCropBoxData();
    if (!(width > 0 && height > 0)) {
        finish({ ok: false, reason: "no-crop" });
        return;
    }
    const image = cropper.getImageData();
    const crop = cropper.getData();
    if (
        !fitsPixelBudget(image.naturalWidth, image.naturalHeight) ||
        !fitsPixelBudget(source.naturalWidth, source.naturalHeight) ||
        !fitsPixelBudget(crop.width, crop.height)
    ) {
        finish({ ok: false, reason: "pixel-budget-exceeded" });
        return;
    }
    const canvas = drawCrop(cropper, source, image, crop) ?? cropper.getCroppedCanvas();
    if (!canvas) {
        finish({ ok: false, reason: "not-ready" });
        return;
    }
    canvas.toBlob(blob => finish(blob ? { ok: true, blob } : { ok: false, reason: "encoding-failed" }), "image/png");
};
