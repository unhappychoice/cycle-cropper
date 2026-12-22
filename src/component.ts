import Stream from "xstream";
import flattenConcurrently from "xstream/extra/flattenConcurrently";
import sampleCombine from "xstream/extra/sampleCombine";
import { isReplacementReady } from "./cropper";
import type { CropperRuntime } from "./cropper-runtime";
import { drawCrop, NaturalSize } from "./draw-crop";
import { intent } from "./intent";
import { CropperInstance, ExportResult, Sinks, Sources } from "./interfaces";
import { model, State } from "./model";
import { createMountedStream, MountedValue } from "./mounted-stream";
import { view } from "./view";

const MAX_PENDING_EXPORTS = 2;
const MAX_CANVAS_PIXELS = 8 * 1024 * 1024;
let nextImageId = 0;

export const CropperComponent = (sources: Sources): Sinks & { dispose(): void } => {
    const imageSelector = `#cropper-image-${++nextImageId}`;
    const imageElement$ = Stream.never<HTMLImageElement | undefined>();
    const actions = intent(sources, imageElement$.startWith(undefined));
    const disposed$ = Stream.never<void>();
    const { state$, isDisposed, isMounted, handleCropKey, dispose: disposeModel } = model(actions);
    const vdom$ = view(
        imageSelector,
        element => imageElement$.shamefullySendNext(element),
        sources.keyboard ? handleCropKey : undefined
    );

    // Invalidation can arrive during delivery of the original mount.
    const currentState = ({ cropper }: State) => cropper === undefined || isMounted(cropper);
    const cropper$ = createMountedStream(
        state$
            .filter(currentState)
            .map<MountedValue<CropperInstance>>(({ cropper }) =>
                cropper === undefined ? undefined : { value: cropper, isCurrent: () => isMounted(cropper) }
            )
            .remember(),
        isDisposed
    );
    const crop$ = state$
        .filter(currentState)
        .map(state => state.crop$)
        .flatten();
    const cropEnd$ = state$
        .filter(currentState)
        .map(state => state.cropEnd$)
        .flatten();
    const cropMove$ = state$
        .filter(currentState)
        .map(state => state.cropMove$)
        .flatten();
    const cropStart$ = state$
        .filter(currentState)
        .map(state => state.cropStart$)
        .flatten();
    const zoom$ = state$
        .filter(currentState)
        .map(state => state.zoom$)
        .flatten();
    const exportCrop = createExporter();
    const exports$ = (sources.export$ || Stream.empty())
        .endWhen(disposed$)
        .compose(sampleCombine(state$.filter(currentState)))
        .filter(() => !isDisposed())
        .map(([, state]) => exportCrop(state.cropper));
    // Deliver results only to the subscription cycle that accepted each request.
    const exportResult$ = Stream.of(exports$)
        .map(requests$ => (isDisposed() ? Stream.empty<ExportResult>() : flattenConcurrently(requests$)))
        .flatten();

    const disconnectAspectRatio =
        sources.aspectRatio$ && connectAspectRatio(state$.filter(currentState), sources.aspectRatio$);
    state$.addListener({});

    const dispose = () => {
        if (isDisposed()) return;
        disposeModel();
        disconnectAspectRatio?.();
        disposed$.shamefullySendNext();
    };

    return { DOM: vdom$, cropper$, crop$, cropEnd$, cropMove$, cropStart$, zoom$, exportResult$, dispose };
};

const connectAspectRatio = (state$: Stream<State>, aspectRatio$: Stream<number>): (() => void) => {
    let state: State | undefined;
    let latestRatio: number | undefined;

    const ratioSubscription = aspectRatio$.subscribe({
        next: selection => {
            const ratio = Math.max(0, selection) || NaN;
            latestRatio = ratio;
            state?.setAspectRatio(ratio);
        }
    });
    const mountSubscription = state$.subscribe({
        next: mounted => {
            state = mounted;
            if (latestRatio !== undefined) mounted.setAspectRatio(latestRatio);
        }
    });

    return () => {
        ratioSubscription.unsubscribe();
        mountSubscription.unsubscribe();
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
    if (
        !fitsPixelBudget(image.naturalWidth, image.naturalHeight) ||
        !fitsPixelBudget(source.naturalWidth, source.naturalHeight) ||
        !fitsPixelBudget(crop.width, crop.height)
    ) {
        finish({ ok: false, reason: "pixel-budget-exceeded" });
        return;
    }
    const canvas = drawCrop(cropper, source, image, crop, width) ?? cropper.getCroppedCanvas();
    if (!canvas) {
        finish({ ok: false, reason: "not-ready" });
        return;
    }
    canvas.toBlob(blob => finish(blob ? { ok: true, blob } : { ok: false, reason: "encoding-failed" }), "image/png");
};
