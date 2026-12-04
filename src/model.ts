import Cropper from "cropperjs";
import Stream from "xstream";
import dropRepeats from "xstream/extra/dropRepeats";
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
    // Let a shared synchronous props stream complete for each sibling subscription.
    const firstProps$ = actions.onPropsLoaded$
        .fold<{ props: Props | null | undefined } | undefined>((first, props) => first ?? { props }, undefined)
        .filter(first => first !== undefined);
    const mount$ = Stream.combine(actions.onImageElementLoaded$.take(1), firstProps$).take(1);
    const { replace, cancel } = createReplacementQueue();
    // Clear any URL buffered before mount when the image subscription is disposed.
    const image$ = Stream.merge<string | undefined>(
        actions.onImageChanged$.endWhen(disposed$).map<string | undefined>(image => image),
        disposed$.map<string | undefined>(() => {
            cancel();
            return undefined;
        })
    ).startWith(undefined);

    return (
        Stream.combine(image$, mount$)
            .fold((state, [image, mount]) => {
                if (!state.cropper) return createState(mount[0] as HTMLImageElement, mount[1].props, image);

                if (image !== undefined) replace(state.cropper, image, state.isEmittingCrop);
                return state;
            }, initialState())
            .compose(dropRepeats())
            // Keep the mounted cropper available to sinks subscribed after initialization.
            .compose(state$ => Stream.merge(state$, Stream.never<State>()))
            .remember()
    );
};

const initialState = (): State => ({
    crop$: Stream.never(),
    cropEnd$: Stream.never(),
    cropMove$: Stream.never(),
    cropStart$: Stream.never(),
    zoom$: Stream.never()
});

const createState = (element: HTMLImageElement, props: Props | null | undefined, image?: string): State => {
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

    if (image !== undefined) element.src = image;
    const cropper = new Cropper(element, options);
    boundOrientationRequest(cropper);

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

const createReplacementQueue = () => {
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
            replaceImage(cropper, image);
            return;
        }
        pending.push(() => replaceImage(cropper, image));
        // Let Cropper.js finish its build and dispatch ready before replacing the image.
        task ??= setTimeout(flush, 0);
    };
    return { replace, cancel };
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
