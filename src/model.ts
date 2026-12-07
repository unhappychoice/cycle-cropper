import Cropper from "cropperjs";
import Stream from "xstream";
import dropRepeats from "xstream/extra/dropRepeats";
import { createCropper, destroyCropper } from "./cropper";
import { Actions } from "./intent";
import { CropEvent, Props, Sinks, ZoomEvent } from "./interfaces";
import { toCropperOptions } from "./options";

type EventSinks = Omit<Sinks, "DOM" | "cropper$" | "exportResult$">;

export interface State extends EventSinks {
    cropper?: Cropper;
    setAspectRatio: (ratio: number) => void;
    replaceImage?: (image: string | undefined) => void;
}

export const model = (actions: Actions): { state$: Stream<State>; dispose(): void } => {
    const disposal$ = Stream.never<void>();
    const disposed$ = disposal$.take(1);
    // Keep the mounted instance available even if an input error resets the fold.
    let mounted: State | undefined;
    const destroyMounted = () => {
        const previous = mounted;
        mounted = undefined;
        previous?.replaceImage?.(undefined);
        if (previous?.cropper) destroyCropper(previous.cropper);
    };

    const props$ = actions.onPropsLoaded$
        .map(props => props ?? undefined)
        .fold(
            (options: { first: Props | undefined; latest: Props | undefined } | undefined, latest) => ({
                first: options ? options.first : latest,
                latest
            }),
            undefined
        )
        .drop(1);

    const mount$ = Stream.combine(actions.onImageElementLoaded$, props$).compose(
        dropRepeats(([previous], [current]) => previous === current)
    );
    const image$ = actions.onImageChanged$
        .filter(image => !!image)
        .map<string | undefined>(image => image)
        .startWith(undefined);
    const updates$ = Stream.merge(
        Stream.combine(image$, mount$).endWhen(disposed$),
        disposed$.map(() => undefined)
    );

    const state$ = updates$
        .fold(
            ({ state, element: previousElement, hasMounted }, update) => {
                const [image, [element, props] = []] = update ?? [];
                if (element === previousElement) {
                    state.replaceImage?.(image);
                    return { state, element, hasMounted };
                }

                destroyMounted();
                const options = hasMounted ? props?.latest : props?.first;
                if (element && options?.data && image === undefined) {
                    return { state: state.cropper ? createState() : state, element: undefined, hasMounted };
                }

                const next = createState(element, options, image);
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
        dispose() {
            disposal$.shamefullySendNext();
            destroyMounted();
        }
    };
};

const createState = (element?: HTMLImageElement, props?: Props, image?: string): State => {
    const crop$ = Stream.never<CropEvent>();
    const cropEnd$ = Stream.never<Cropper.CropEndEvent>();
    const cropMove$ = Stream.never<Cropper.CropMoveEvent>();
    const cropStart$ = Stream.never<Cropper.CropStartEvent>();
    const zoom$ = Stream.never<ZoomEvent>();

    let pendingRatio: number | undefined;
    const applyPendingRatio = () => {
        if (pendingRatio === undefined || !cropper?.ready || cropper.disabled) return;
        const ratio = pendingRatio;
        pendingRatio = undefined;
        if (!Object.is(ratio, cropper.options.aspectRatio)) cropper.setAspectRatio(ratio);
    };
    let cropDepth = 0;
    const crop = (e: CropEvent) => {
        // Cropper emits the initial crop before ready. Applying the queued ratio emits the updated crop.
        if (pendingRatio !== undefined && !Object.is(pendingRatio, cropper?.options.aspectRatio)) return;
        cropDepth++;
        try {
            crop$.shamefullySendNext(e);
        } finally {
            cropDepth--;
        }
    };
    const cropend = (e: Cropper.CropEndEvent) => cropEnd$.shamefullySendNext(e);
    const cropmove = (e: Cropper.CropMoveEvent) => cropMove$.shamefullySendNext(e);
    const cropstart = (e: Cropper.CropStartEvent) => cropStart$.shamefullySendNext(e);
    const zoom = (e: ZoomEvent) => zoom$.shamefullySendNext(e);

    const cropperOptions = toCropperOptions(props);
    const options: Cropper.Options = {
        ...cropperOptions,
        ready(event) {
            applyPendingRatio();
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

    const cropper = mounted?.cropper as
        (Cropper & { ready: boolean; disabled: boolean; options: { aspectRatio: number } }) | undefined;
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

    const replaceImage = mounted && deferCropReplacements(mounted, () => cropDepth > 0);
    return { cropper, replaceImage, setAspectRatio, crop$, cropEnd$, cropMove$, cropStart$, zoom$ };
};

const deferCropReplacements = (
    { cropper, replaceImage }: ReturnType<typeof createCropper>,
    isEmittingCrop: () => boolean
): ((image: string | undefined) => void) => {
    const pending: string[] = [];
    let task: ReturnType<typeof setTimeout> | undefined;
    let destroyed = false;
    const clearPending = () => {
        clearTimeout(task);
        pending.length = 0;
        task = undefined;
    };
    const destroy = cropper.destroy;
    cropper.destroy = function () {
        destroyed = true;
        clearPending();
        return destroy.call(this);
    };
    const flush = () => {
        for (const image of pending) replaceImage(image);
        pending.length = 0;
        task = undefined;
    };

    return image => {
        if (image === undefined) {
            clearPending();
        } else if (isEmittingCrop() || task !== undefined) {
            if (destroyed) return;
            pending.push(image);
            // Let Cropper.js finish its build and dispatch ready before replacing the image.
            task ??= setTimeout(flush, 0);
            return;
        }
        replaceImage(image);
    };
};
