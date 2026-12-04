import Cropper from "cropperjs";
import Stream from "xstream";
import dropRepeats from "xstream/extra/dropRepeats";
import { destroyCropper, replaceImage } from "./cropper";
import { Actions } from "./intent";
import { Props, Sinks } from "./interfaces";
import { toCropperOptions } from "./options";
import { boundOrientationRequest } from "./orientation";

type EventSinks = Omit<Sinks, "DOM" | "cropper$" | "exportResult$">;

export interface State extends EventSinks {
    cropper?: Cropper;
    isEmittingCrop?: boolean;
}

export const model = (actions: Actions, disposed$: Stream<void>): Stream<State> => {
    const appliedImages = new WeakMap<Cropper, string>();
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
    const { replace, cancel } = createReplacementQueue(appliedImages);
    const image$ = Stream.merge<string | undefined>(
        actions.onImageChanged$.endWhen(disposed$).map<string | undefined>(image => image),
        disposed$.map<string | undefined>(() => {
            cancel();
            return undefined;
        })
    ).startWith(undefined);

    return Stream.combine(image$, mount$)
        .fold(
            ({ state, element: previousElement, hasMounted }, [image, [element, props]]) => {
                if (element === previousElement) {
                    if (state.cropper && image !== undefined) replace(state.cropper, image, state.isEmittingCrop);
                    return { state, element, hasMounted };
                }

                cancel();
                if (state.cropper) destroyCropper(state.cropper);
                const mounted = createState(element, hasMounted ? props?.latest : props?.first, image);
                if (mounted.cropper && image) appliedImages.set(mounted.cropper, image);
                return {
                    state: mounted,
                    element,
                    hasMounted: hasMounted || element !== undefined
                };
            },
            { state: createState(), element: undefined as HTMLImageElement | undefined, hasMounted: false }
        )
        .map(({ state }) => state)
        .compose(dropRepeats())
        .compose(state$ => Stream.merge(state$, Stream.never<State>()))
        .remember();
};

const createState = (element?: HTMLImageElement, props?: Props, image?: string): State => {
    const crop$ = Stream.never<Cropper.CropEvent>();
    const cropEnd$ = Stream.never<Cropper.CropEndEvent>();
    const cropMove$ = Stream.never<Cropper.CropMoveEvent>();
    const cropStart$ = Stream.never<Cropper.CropStartEvent>();
    const zoom$ = Stream.never<Cropper.ZoomEvent>();

    let cropDepth = 0;
    const crop = (e: Cropper.CropEvent) => {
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
    const zoom = (e: Cropper.ZoomEvent) => zoom$.shamefullySendNext(e);

    const options = {
        ...toCropperOptions(props),
        crop,
        cropend,
        cropmove,
        cropstart,
        zoom
    };

    if (element && image !== undefined) element.src = image;
    const cropper = element && new Cropper(element, options);

    if (cropper) boundOrientationRequest(cropper);

    return {
        cropper,
        get isEmittingCrop() {
            return cropDepth > 0;
        },
        crop$,
        cropEnd$,
        cropMove$,
        cropStart$,
        zoom$
    };
};

const createReplacementQueue = (appliedImages: WeakMap<Cropper, string>) => {
    const pending: (() => void)[] = [];
    let task: ReturnType<typeof setTimeout> | undefined;
    const cancel = () => {
        clearTimeout(task);
        pending.length = 0;
        task = undefined;
    };
    const flush = () => {
        for (const replace of pending) replace();
        cancel();
    };
    const replace = (cropper: Cropper, image: string, isEmittingCrop?: boolean) => {
        if (!isEmittingCrop && task === undefined) {
            replaceImage(cropper, image, appliedImages);
            return;
        }
        const { element } = cropper as Cropper & { element: HTMLImageElement & { cropper?: Cropper } };
        pending.push(() => {
            // Cropper.js clears its instance from the element on destroy.
            if (element.cropper === cropper) replaceImage(cropper, image, appliedImages);
        });
        // Let Cropper.js finish its build and dispatch ready before replacing the image.
        task ??= setTimeout(flush, 0);
    };
    return { replace, cancel };
};
