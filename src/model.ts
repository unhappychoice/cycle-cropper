import Stream from "xstream";
import dropRepeats from "xstream/extra/dropRepeats";
import { createCropper, isReplacementReady } from "./cropper";
import type { CropperRuntime } from "./cropper-runtime";
import { Actions } from "./intent";
import { CropEndEvent, CropEvent, CropMoveEvent, CropStartEvent, EventSinks, Props, ZoomEvent } from "./interfaces";
import { handleCropKey } from "./keyboard";
import { CropperOptions, toCropperOptions } from "./options";

export interface State extends EventSinks {
    cropper: CropperRuntime | undefined;
    setAspectRatio: (ratio: number) => void;
    replaceImage: ((image: string | undefined) => void) | undefined;
    handleCropKey: (event: KeyboardEvent) => void;
}

const invalidated = Symbol("invalidated");

export const model = (actions: Actions) => {
    const disposal$ = Stream.never<void>();
    const disposed$ = disposal$.take(1);
    const invalidated$ = Stream.never<typeof invalidated>();
    let disposed = false;
    // Keep a failed mount for cleanup, but stop forwarding selections to it.
    let mounted: State | undefined;
    let inputsFailed = false;
    let latestRatio: number | undefined;
    const ratioSubscription = actions.onAspectRatioChanged$?.subscribe({
        next: selection => {
            latestRatio = Math.max(0, selection) || NaN;
            if (!inputsFailed) mounted?.setAspectRatio(latestRatio);
        }
    });
    const destroyMounted = () => {
        const previous = mounted;
        mounted = undefined;
        previous?.cropper?.destroy();
    };

    // A deferred remount needs props updates even when the mount stream drops them.
    let latestProps: Props | undefined;
    const firstProps$ = actions.onPropsLoaded$
        .map(props => (latestProps = props ?? undefined))
        .fold((first: { value: Props | undefined } | undefined, props) => first ?? { value: props }, undefined)
        .drop(1);

    const mount$ = Stream.combine(actions.onImageElementLoaded$, firstProps$).compose(
        dropRepeats(([previous], [current]) => previous === current)
    );
    const image$ = actions.onImageChanged$
        .filter(image => !!image)
        .map<string | undefined>(image => image)
        .startWith(undefined);
    const inputs$ = Stream.combine(image$, mount$);
    const activeInputs$ = Stream.of(inputs$)
        .map(inputs => {
            if (disposed) return Stream.empty();
            return inputs.replaceError(error => {
                inputsFailed = true;
                throw error;
            });
        })
        .flatten()
        .endWhen(disposed$);
    const updates$ = Stream.merge(
        activeInputs$,
        disposed$.map(() => undefined),
        invalidated$
    );

    const state$ = updates$
        .fold(
            ({ state, element: previousElement, hasMounted }, update) => {
                if (update === invalidated) return { state: createState(), element: previousElement, hasMounted };
                const [image, [element, firstProps] = []] = (disposed ? undefined : update) ?? [];
                if (element === previousElement) {
                    state.replaceImage?.(image);
                    return { state, element, hasMounted };
                }

                destroyMounted();
                const options = hasMounted ? latestProps : firstProps?.value;
                if (element && options?.data && image === undefined) {
                    return { state: state.cropper ? createState() : state, element: undefined, hasMounted };
                }

                const next: State = createState(element, options, image, () => {
                    if (mounted !== next) return;
                    mounted = undefined;
                    invalidated$.shamefullySendNext(invalidated);
                });
                if (next.cropper) {
                    mounted = next;
                    inputsFailed = false;
                    if (latestRatio !== undefined) next.setAspectRatio(latestRatio);
                }
                return { state: next, element, hasMounted: hasMounted || element !== undefined };
            },
            { state: createState(), element: undefined as HTMLImageElement | undefined, hasMounted: false }
        )
        .map(({ state }) => state)
        .compose(dropRepeats())
        .compose(state$ => Stream.merge(state$, Stream.never<State>()))
        .remember();

    return {
        state$,
        isDisposed: () => disposed,
        handleCropKey: (event: KeyboardEvent) => mounted?.handleCropKey(event),
        isMounted: (cropper: CropperRuntime) => mounted?.cropper === cropper,
        dispose() {
            if (disposed) return;
            disposed = true;
            ratioSubscription?.unsubscribe();
            disposal$.shamefullySendNext();
            destroyMounted();
        }
    };
};

const createState = (element?: HTMLImageElement, props?: Props, image?: string, onDestroy?: () => void): State => {
    const crop$ = Stream.never<CropEvent>();
    const cropEnd$ = Stream.never<CropEndEvent>();
    const cropMove$ = Stream.never<CropMoveEvent>();
    const cropStart$ = Stream.never<CropStartEvent>();
    const zoom$ = Stream.never<ZoomEvent>();

    let cropper: CropperRuntime | undefined;
    let pendingRatio: number | undefined;
    let eventDepth = 0;
    const applyPendingRatio = () => {
        if (eventDepth > 0) return;
        eventDepth++;
        try {
            // Applying a ratio can synchronously emit another crop and queue another selection.
            while (pendingRatio !== undefined && cropper?.ready && !cropper.disabled) {
                const ratio = pendingRatio;
                pendingRatio = undefined;
                if (Object.is(ratio, cropper.options.aspectRatio)) continue;
                rebaseCropBoxDrag(cropper);
                cropper.setAspectRatio(ratio);
            }
        } finally {
            eventDepth--;
        }
    };
    const emit = <T>(stream: Stream<T>, event: T) => {
        eventDepth++;
        try {
            stream.shamefullySendNext(event);
        } finally {
            eventDepth--;
            applyPendingRatio();
        }
    };
    const crop = (e: CropEvent) => {
        // A newer ratio can be queued while another crop event is being delivered.
        if (pendingRatio !== undefined && !Object.is(pendingRatio, cropper?.options.aspectRatio)) return;
        emit(crop$, e);
    };
    const cropend = (e: CropEndEvent) => emit(cropEnd$, e);
    const cropmove = (e: CropMoveEvent) => emit(cropMove$, e);
    const cropstart = (e: CropStartEvent) => {
        const pointers = cropper?.pointers;
        emit(cropStart$, e);
        // Cropper.js assigns the action after dispatch, even if a listener cleared the pointers.
        if (cropper?.pointers !== pointers) e.preventDefault();
    };
    const zoom = (e: ZoomEvent) => emit(zoom$, e);

    const cropperOptions = toCropperOptions(props);
    const options: CropperOptions = {
        ...cropperOptions,
        getPendingRatio: () => pendingRatio,
        ready(event) {
            applyPendingRatio();
            // A crop listener can tear down the instance before ready is dispatched or during ratio application.
            if (cropper?.ready === false) return;
            cropperOptions.ready?.call(this, event);
        },
        crop,
        cropend,
        cropmove,
        cropstart,
        zoom
    };

    if (element && image !== undefined) element.src = image;
    const mounted = element && createCropper(element, options, image, onDestroy, () => eventDepth > 0);

    cropper = mounted?.cropper;
    if (cropper) {
        // Re-enabling an existing cropper does not trigger another ready event.
        const enable = cropper.enable;
        cropper.enable = function () {
            const result = enable.call(this);
            applyPendingRatio();
            return result;
        };
    }
    const setAspectRatio = (ratio: number) => {
        pendingRatio = ratio;
        applyPendingRatio();
    };

    const onCropKey = (event: KeyboardEvent) => {
        if (cropper?.ready && !cropper.disabled && isReplacementReady(cropper)) handleCropKey(cropper, event);
    };
    return {
        cropper,
        replaceImage: mounted?.replaceImage,
        setAspectRatio,
        handleCropKey: onCropKey,
        crop$,
        cropEnd$,
        cropMove$,
        cropStart$,
        zoom$
    };
};

const rebaseCropBoxDrag = (cropper: CropperRuntime) => {
    if (!cropper.cropBoxDragStartData) return;
    // Cropper.js snapshots the box on the next move and measures displacement from the pointer start.
    cropper.cropBoxDragStartData = null;
    const { pointers } = cropper;
    Object.keys(pointers).forEach(key => {
        const pointer = pointers[key]!;
        pointer.startX = pointer.endX;
        pointer.startY = pointer.endY;
    });
};
