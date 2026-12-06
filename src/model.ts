import Cropper from "cropperjs";
import Stream from "xstream";
import dropRepeats from "xstream/extra/dropRepeats";
import { createCropper, destroyCropper } from "./cropper";
import { Actions } from "./intent";
import { Props, Sinks } from "./interfaces";
import { toCropperOptions } from "./options";

type EventSinks = Omit<Sinks, "DOM" | "cropper$" | "exportResult$">;

export interface State extends EventSinks {
    cropper?: Cropper;
    replaceImage?: (image: string | undefined) => void;
}

export const model = (actions: Actions, disposed$: Stream<void>): Stream<State> => {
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
    const image$ = actions.onImageChanged$.map<string | undefined>(image => image).startWith(undefined);
    const updates$ = Stream.merge(
        Stream.combine(image$, mount$).endWhen(disposed$),
        disposed$.map(() => undefined)
    );

    return updates$
        .fold(
            ({ state, element: previousElement, hasMounted }, update) => {
                const [image, [element, props] = []] = update ?? [];
                if (element === previousElement) {
                    state.replaceImage?.(image);
                    return { state, element, hasMounted };
                }

                state.replaceImage?.(undefined);
                if (state.cropper) destroyCropper(state.cropper);
                return {
                    state: createState(element, hasMounted ? props?.latest : props?.first, image),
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
    const mounted = element && createCropper(element, options, image);

    const replaceImage = mounted && deferCropReplacements(mounted, () => cropDepth > 0);

    return { cropper: mounted?.cropper, replaceImage, crop$, cropEnd$, cropMove$, cropStart$, zoom$ };
};

const deferCropReplacements = (
    { cropper, replaceImage }: ReturnType<typeof createCropper>,
    isEmittingCrop: () => boolean
): ((image: string | undefined) => void) => {
    const { element } = cropper as Cropper & { element: HTMLImageElement & { cropper?: Cropper } };
    const pending: string[] = [];
    let task: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
        for (const image of pending) {
            if (element.cropper === cropper) replaceImage(image);
        }
        pending.length = 0;
        task = undefined;
    };

    return image => {
        if (image === undefined) {
            clearTimeout(task);
            pending.length = 0;
            task = undefined;
        } else if (isEmittingCrop() || task !== undefined) {
            pending.push(image);
            // Let Cropper.js finish its build and dispatch ready before replacing the image.
            task ??= setTimeout(flush, 0);
            return;
        }
        replaceImage(image);
    };
};
