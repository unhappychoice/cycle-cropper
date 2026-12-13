import Cropper from "cropperjs";
import Stream from "xstream";
import dropRepeats from "xstream/extra/dropRepeats";
import { createCropper, isReplacementReady } from "./cropper";
import { Actions } from "./intent";
import { CropEvent, Props, Sinks, ZoomEvent } from "./interfaces";
import { handleCropKey } from "./keyboard";
import { CropperOptions, toCropperOptions } from "./options";

type EventSinks = Omit<Sinks, "DOM" | "cropper$" | "exportResult$">;

export interface State extends EventSinks {
    cropper: Cropper | undefined;
    setAspectRatio: (ratio: number) => void;
    replaceImage: ((image: string | undefined) => void) | undefined;
    handleCropKey: (event: KeyboardEvent) => void;
}

const invalidated = Symbol("invalidated");

export const model = (actions: Actions) => {
    const disposal$ = Stream.never<void>();
    const disposed$ = disposal$.take(1);
    const invalidated$ = Stream.never<typeof invalidated>();
    // Keep the mounted instance available even if an input error resets the fold.
    let mounted: State | undefined;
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
    const updates$ = Stream.merge(
        Stream.combine(image$, mount$).endWhen(disposed$),
        disposed$.map(() => undefined),
        invalidated$
    );

    const state$ = updates$
        .fold(
            ({ state, element: previousElement, hasMounted }, update) => {
                if (update === invalidated) return { state: createState(), element: previousElement, hasMounted };
                const [image, [element, firstProps] = []] = update ?? [];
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
                if (next.cropper) mounted = next;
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
        handleCropKey: (event: KeyboardEvent) => mounted?.handleCropKey(event),
        isMounted: (cropper: Cropper) => mounted?.cropper === cropper,
        dispose() {
            disposal$.shamefullySendNext();
            destroyMounted();
        }
    };
};

const createState = (element?: HTMLImageElement, props?: Props, image?: string, onDestroy?: () => void): State => {
    const crop$ = Stream.never<CropEvent>();
    const cropEnd$ = Stream.never<Cropper.CropEndEvent>();
    const cropMove$ = Stream.never<Cropper.CropMoveEvent>();
    const cropStart$ = Stream.never<Cropper.CropStartEvent>();
    const zoom$ = Stream.never<ZoomEvent>();

    let cropper:
        (Cropper & { ready: boolean; disabled: boolean; options: Cropper.Options; cropped: boolean }) | undefined;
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
                if (!Object.is(ratio, cropper.options.aspectRatio)) cropper.setAspectRatio(ratio);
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
        // Cropper emits the initial crop before ready. Applying the queued ratio emits the updated crop.
        if (pendingRatio !== undefined && !Object.is(pendingRatio, cropper?.options.aspectRatio)) return;
        emit(crop$, e);
    };
    const cropend = (e: Cropper.CropEndEvent) => cropEnd$.shamefullySendNext(e);
    const cropmove = (e: Cropper.CropMoveEvent) => emit(cropMove$, e);
    const cropstart = (e: Cropper.CropStartEvent) => emit(cropStart$, e);
    const zoom = (e: ZoomEvent) => emit(zoom$, e);

    const cropperOptions = toCropperOptions(props);
    const options: CropperOptions = {
        ...cropperOptions,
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
    const mounted = element && createCropper(element, options, image);

    cropper = mounted?.cropper as typeof cropper;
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

    const replaceImage =
        mounted && cropper && deferImageReplacements(cropper, mounted.replaceImage, () => eventDepth > 0, onDestroy);
    const onCropKey = (event: KeyboardEvent) => {
        if (cropper?.ready && !cropper.disabled && isReplacementReady(cropper)) handleCropKey(cropper, event);
    };
    return {
        cropper,
        replaceImage,
        setAspectRatio,
        handleCropKey: onCropKey,
        crop$,
        cropEnd$,
        cropMove$,
        cropStart$,
        zoom$
    };
};

const deferImageReplacements = (
    cropper: Cropper & { disabled: boolean },
    replaceImage: (image: string | undefined) => void,
    isEmittingEvent: () => boolean,
    onDestroy?: () => void
): ((image: string | undefined) => void) => {
    let pendingReplacement: (() => void) | undefined;
    let task: ReturnType<typeof setTimeout> | undefined;
    let destroyed = false;
    const clearPending = () => {
        clearTimeout(task);
        pendingReplacement = undefined;
        task = undefined;
    };
    const destroy = cropper.destroy;
    cropper.destroy = function () {
        if (destroyed) return this;
        destroyed = true;
        clearPending();
        replaceImage(undefined);
        try {
            return destroy.call(this);
        } finally {
            onDestroy?.();
        }
    };
    const flush = () => {
        const replace = pendingReplacement;
        pendingReplacement = undefined;
        task = undefined;
        replace?.();
    };
    const defer = (replace: () => void): void => {
        pendingReplacement = replace;
        // Let Cropper.js finish handling the event before replacing the image.
        task ??= setTimeout(flush, 0);
    };
    const replace = cropper.replace;
    cropper.replace = function (url, hasSameSize) {
        if (destroyed) return this;
        if (url && !cropper.disabled) {
            if (isEmittingEvent()) {
                defer(() => replace.call(this, url, hasSameSize));
                return this;
            }
            clearPending();
        }
        return replace.call(this, url, hasSameSize);
    };

    return image => {
        if (destroyed) return;
        if (image === undefined) {
            clearPending();
        } else if (isEmittingEvent() || task !== undefined) {
            defer(() => replaceImage(image));
            return;
        }
        replaceImage(image);
    };
};
