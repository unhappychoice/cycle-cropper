import Cropper from "cropperjs";
import Stream from "xstream";
import dropRepeats from "xstream/extra/dropRepeats";
import { destroyCropper, observeSizingErrors, replaceImage } from "./cropper";
import { Actions } from "./intent";
import { Props, Sinks } from "./interfaces";
import { toCropperOptions } from "./options";
import { boundOrientationRequest } from "./orientation";

type EventSinks = Omit<Sinks, "DOM" | "cropper$" | "exportResult$">;

export interface State extends EventSinks {
    cropper?: Cropper;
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
    const image$ = Stream.merge<string | undefined>(
        actions.onImageChanged$.endWhen(disposed$).map<string | undefined>(image => image),
        disposed$.map<string | undefined>(() => undefined)
    ).startWith(undefined);

    return Stream.combine(image$, mount$)
        .fold(
            ({ state, element: previousElement, hasMounted }, [image, [element, props]]) => {
                if (element === previousElement) {
                    if (state.cropper && image !== undefined) replaceImage(state.cropper, image, appliedImages);
                    return { state, element, hasMounted };
                }

                if (state.cropper) destroyCropper(state.cropper);
                return {
                    state: createState(appliedImages, element, hasMounted ? props?.latest : props?.first, image),
                    element,
                    hasMounted: hasMounted || element !== undefined
                };
            },
            { state: createState(appliedImages), element: undefined as HTMLImageElement | undefined, hasMounted: false }
        )
        .map(({ state }) => state)
        .compose(dropRepeats())
        .compose(state$ => Stream.merge(state$, Stream.never<State>()))
        .remember();
};

const createState = (
    appliedImages: WeakMap<Cropper, string>,
    element?: HTMLImageElement,
    props?: Props,
    image?: string
): State => {
    const crop$ = Stream.never<Cropper.CropEvent>();
    const cropEnd$ = Stream.never<Cropper.CropEndEvent>();
    const cropMove$ = Stream.never<Cropper.CropMoveEvent>();
    const cropStart$ = Stream.never<Cropper.CropStartEvent>();
    const zoom$ = Stream.never<Cropper.ZoomEvent>();

    const crop = (e: Cropper.CropEvent) => crop$.shamefullySendNext(e);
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

    if (cropper) {
        if (image) appliedImages.set(cropper, image);
        observeSizingErrors(cropper, appliedImages);
        boundOrientationRequest(cropper);
    }

    return { cropper, crop$, cropEnd$, cropMove$, cropStart$, zoom$ };
};
