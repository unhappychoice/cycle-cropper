import Cropper from "cropperjs";
import Stream, { InternalListener } from "xstream";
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
    const actions = intent(sources, imageSelector);
    const disposed$ = Stream.never<void>();
    const state$ = model(actions, disposed$.take(1));
    const vdom$ = view(imageSelector);

    const cropper$ = createMountedStream(
        state$.map(({ cropper }) => (cropper === undefined ? undefined : { value: cropper })).remember()
    );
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

type MountedValue<T> = { value: T } | undefined;
const mountedValues = Symbol("mountedValues");
type MountedStream<T> = Stream<T> & { [mountedValues]?: Stream<MountedValue<T>> };

const createMountedStream = <T>(mounted$: Stream<MountedValue<T>>): Stream<T> => {
    let current: MountedValue<T>;
    const stream: MountedStream<T> = new Stream<T>({
        _start: () => mounted$._add(listener),
        _stop: () => {
            mounted$._remove(listener);
            current = undefined;
        }
    });
    const listener: InternalListener<MountedValue<T>> = {
        _n: mounted => {
            current = mounted;
            if (mounted !== undefined) stream._n(mounted.value);
        },
        _e: stream._e.bind(stream),
        _c: stream._c.bind(stream)
    };

    const initialTarget = stream["_target"];
    const add = stream._add.bind(stream);
    stream._add = subscriber => {
        // The first listener receives the current state when the producer starts.
        const replay = stream["_target"] === initialTarget ? current : undefined;
        add(subscriber);
        if (replay !== undefined) subscriber._n(replay.value);
    };

    stream.map = project => {
        // Carry unmounts through maps without passing them to the projection.
        const mapped$ = mounted$
            .map(mounted => (mounted === undefined ? undefined : { value: project(mounted.value) }))
            .remember();
        return createMountedStream(mapped$);
    };
    stream[mountedValues] = mounted$;
    stream.replaceError = replace =>
        createMountedStream(
            mounted$.replaceError(error => {
                const fallback: MountedStream<T> = replace(error);
                const values$ = fallback[mountedValues] ?? fallback.map<MountedValue<T>>(value => ({ value }));
                return values$.startWith(undefined);
            })
        );
    stream.take = amount => createMountedStream(takeMounted(mounted$, amount));
    stream.endWhen = other => createMountedStream(mounted$.endWhen(other));
    stream.debug = (labelOrSpy?: string | ((value: T) => void)) =>
        createMountedStream(
            mounted$.debug(mounted => {
                if (mounted === undefined) return;
                if (typeof labelOrSpy === "function") labelOrSpy(mounted.value);
                else if (labelOrSpy) console.log(`${labelOrSpy}:`, mounted.value);
                else console.log(mounted.value);
            })
        );

    return stream;
};

const takeMounted = <T>(mounted$: Stream<MountedValue<T>>, amount: number): Stream<MountedValue<T>> => {
    if (amount <= 0) return Stream.empty();

    let listener: InternalListener<MountedValue<T>>;
    return Stream.createWithMemory<MountedValue<T>>({
        start: out => {
            let taken = 0;
            listener = {
                _n: mounted => {
                    // Unmounts clear replay without using up a value.
                    const count = mounted === undefined ? taken : ++taken;
                    if (mounted === undefined || count <= amount) out.next(mounted);
                    if (mounted !== undefined && count === amount) out.complete();
                },
                _e: out.error.bind(out),
                _c: out.complete.bind(out)
            };
            mounted$._add(listener);
        },
        stop: () => mounted$._remove(listener)
    });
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
        const { width, height } = cropper.getCropBoxData();
        if (!(width > 0 && height > 0)) {
            resolve({ ok: false, reason: "no-crop" });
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
        const canvas = drawCrop(cropper, source, image, crop) ?? cropper.getCroppedCanvas();
        if (!canvas) {
            resolve({ ok: false, reason: "not-ready" });
            return;
        }
        canvas.toBlob(
            blob => resolve(blob ? { ok: true, blob } : { ok: false, reason: "encoding-failed" }),
            "image/png"
        );
    });
