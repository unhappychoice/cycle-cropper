import Stream from "xstream";
import { InternalListener, MemoryStream } from "xstream";
import dropRepeats from "xstream/extra/dropRepeats";
import flattenConcurrently from "xstream/extra/flattenConcurrently";
import sampleCombine from "xstream/extra/sampleCombine";
import { isReplacementReady } from "./cropper";
import { cropperRoots } from "./cropper-preview";
import type { CropperRuntime } from "./cropper-runtime";
import { drawCrop } from "./draw-crop";
import { intent } from "./intent";
import { CropperInstance, ExportResult, Sinks, Sources } from "./interfaces";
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
    const { state$, isDisposed, isMounted, handleCropKey, dispose: disposeModel } = model(actions);
    let source: HTMLImageElement | undefined;
    const setSource = (element?: HTMLImageElement) => {
        if (source) cropperRoots.delete(source);
        source = element;
        if (source) cropperRoots.add(source);
    };
    const vdom$ = view(
        imageSelector,
        element => {
            if (isDisposed()) return;
            setSource(element);
            imageElement$.shamefullySendNext(element);
        },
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
        setSource(undefined);
        disconnectAspectRatio?.();
        disposed$.shamefullySendNext();
    };

    return { DOM: vdom$, cropper$, crop$, cropEnd$, cropMove$, cropStart$, zoom$, exportResult$, dispose };
};

type MountedValue<T> = { value: T; isCurrent?: () => boolean } | undefined;
const mountedValues = Symbol("mountedValues");
type MountedStream<T> = Stream<T> & { [mountedValues]?: Stream<MountedValue<T>> };

// A listener can destroy the cropper while its mount is still being delivered.
const isCurrentMount = <T>(mounted: MountedValue<T>): mounted is NonNullable<MountedValue<T>> =>
    mounted !== undefined && (mounted.isCurrent?.() ?? true);

const isCurrentNotification = <T>(mounted: MountedValue<T>): boolean =>
    mounted === undefined || isCurrentMount(mounted);

const transformMounted = <T, U>(
    mounted$: Stream<MountedValue<T>>,
    transform: (mounted: NonNullable<MountedValue<T>>) => MountedValue<U>
): Stream<MountedValue<U>> =>
    mounted$
        .filter(isCurrentNotification)
        .map(mounted => ({ mounted, result: mounted === undefined ? undefined : transform(mounted) }))
        // User callbacks can remount before the previous projection or predicate returns.
        .filter(({ mounted }) => isCurrentNotification(mounted))
        .map(({ result }) => result)
        .remember();

function createMountedStream<T>(mounted$: Stream<MountedValue<T>>, isDisposed: () => boolean): Stream<T>;
function createMountedStream<T>(
    mounted$: Stream<MountedValue<T>>,
    isDisposed: () => boolean,
    StreamType: typeof MemoryStream
): MemoryStream<T>;
function createMountedStream<T>(
    mounted$: Stream<MountedValue<T>>,
    isDisposed: () => boolean,
    StreamType: typeof Stream = Stream
): Stream<T> {
    let current: MountedValue<T>;
    const stream: MountedStream<T> = new StreamType<T>({
        _start: () => mounted$._add(listener),
        _stop: () => {
            mounted$._remove(listener);
            current = undefined;
        }
    });
    const listener: InternalListener<MountedValue<T>> = {
        _n: mounted => {
            if (isDisposed() || !isCurrentNotification(mounted)) return;
            current = mounted;
            if (current !== undefined)
                notifyMount(stream, current.value, () => isDisposed() || !isCurrentMount(mounted));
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
        if (isCurrentMount(replay) && !isDisposed()) subscriber._n(replay.value);
    };

    const derive = <U>(values$: Stream<MountedValue<U>>): Stream<U> =>
        stream instanceof MemoryStream
            ? createMountedStream(values$, isDisposed, MemoryStream)
            : createMountedStream(values$, isDisposed);

    stream.map = project => {
        // Carry invalidation through maps without passing it to the projection.
        const mapped$ = transformMounted(mounted$, mounted =>
            isDisposed() ? undefined : { ...mounted, value: project(mounted.value) }
        );
        return derive(mapped$);
    };
    stream.filter = (predicate: (value: T) => boolean) => {
        const filtered$ = transformMounted(mounted$, mounted =>
            !isDisposed() && predicate(mounted.value) ? mounted : undefined
        );
        return createMountedStream(filtered$, isDisposed);
    };
    // Replay the mount state so an unmount clears the remembered value.
    stream.remember = () =>
        stream instanceof MemoryStream ? stream : createMountedStream(mounted$.remember(), isDisposed, MemoryStream);
    stream.startWith = value => {
        const initial = { value };
        const started$ = mounted$
            .map(mounted =>
                mounted === undefined
                    ? undefined
                    : { value: mounted.value, isCurrent: () => !isDisposed() && isCurrentMount(mounted) }
            )
            // Keep the seed until the source delivers its first value.
            .fold<MountedValue<T>>(
                (latest, mounted) => (latest === initial && !isCurrentMount(mounted) ? initial : mounted),
                initial
            )
            .compose(dropRepeats((previous, current) => previous === initial && current === initial))
            .remember();
        // The seed is independent of the component lifecycle.
        return createMountedStream(started$, () => false, MemoryStream);
    };
    stream[mountedValues] = mounted$;
    stream.replaceError = replace =>
        derive(
            mounted$.replaceError(error => {
                const fallback: MountedStream<T> = replace(error);
                const values$ = fallback[mountedValues] ?? fallback.map<MountedValue<T>>(value => ({ value }));
                return values$.startWith(undefined);
            })
        );
    stream.take = amount => derive(takeMounted(mounted$, amount));
    stream.drop = amount => createMountedStream(dropMounted(mounted$, amount), isDisposed);
    stream.endWhen = other => derive(mounted$.endWhen(other));
    stream.debug = (labelOrSpy?: string | ((value: T) => void)) =>
        derive(
            mounted$
                .debug(mounted => {
                    if (!isCurrentMount(mounted) || isDisposed()) return;
                    if (typeof labelOrSpy === "function") labelOrSpy(mounted.value);
                    else if (labelOrSpy) console.log(`${labelOrSpy}:`, mounted.value);
                    else console.log(mounted.value);
                })
                .filter(isCurrentNotification)
                .remember()
        );

    return stream;
}

const notifyMount = <T>(stream: Stream<T>, value: T, shouldStop: () => boolean): void => {
    // Like xstream, snapshot listeners before notifying them. A callback can invalidate the mount.
    const subscribers = stream["_ils"].slice();
    if (stream["_d"]) stream["_dl"]._n(value);
    for (const subscriber of subscribers) {
        if (shouldStop()) break;
        subscriber._n(value);
    }
};

const takeMounted = <T>(mounted$: Stream<MountedValue<T>>, amount: number): Stream<MountedValue<T>> => {
    if (amount <= 0) return Stream.empty();

    let listener: InternalListener<MountedValue<T>>;
    return Stream.createWithMemory<MountedValue<T>>({
        start: out => {
            let taken = 0;
            listener = {
                _n: mounted => {
                    if (!isCurrentNotification(mounted)) return;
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

const dropMounted = <T>(mounted$: Stream<MountedValue<T>>, amount: number): Stream<MountedValue<T>> => {
    let listener: InternalListener<MountedValue<T>>;
    return Stream.createWithMemory<MountedValue<T>>({
        start: out => {
            let dropped = 0;
            listener = {
                _n: mounted => {
                    if (isCurrentNotification(mounted) && (mounted === undefined || dropped++ >= amount))
                        out.next(mounted);
                },
                _e: out.error.bind(out),
                _c: out.complete.bind(out)
            };
            mounted$._add(listener);
        },
        stop: () => mounted$._remove(listener)
    });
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

const encodeCrop = (cropper: CropperRuntime | undefined, finish: (result: ExportResult) => void): void => {
    const source = cropper?.getCanvasData();
    if (!cropper || source?.naturalWidth === undefined || !isReplacementReady(cropper)) {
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
    const canvas = drawCrop(cropper, source, image, crop, width) ?? cropper.getCroppedCanvas();
    if (!canvas) {
        finish({ ok: false, reason: "not-ready" });
        return;
    }
    canvas.toBlob(blob => finish(blob ? { ok: true, blob } : { ok: false, reason: "encoding-failed" }), "image/png");
};
