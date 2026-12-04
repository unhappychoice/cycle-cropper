import Cropper from "cropperjs";
import Stream from "xstream";
import dropRepeats from "xstream/extra/dropRepeats";
import { destroyCropper } from "./cropper";
import { Actions } from "./intent";
import { Props, Sinks } from "./interfaces";
import { toCropperOptions } from "./options";
import { boundOrientationRequest } from "./orientation";

type EventSinks = Omit<Sinks, "DOM" | "cropper$" | "exportResult$">;

export interface State extends EventSinks {
    cropper?: Cropper;
}

export const model = (actions: Actions): Stream<State> => {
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

    return (
        Stream.combine(actions.onImageElementLoaded$, props$)
            .compose(dropRepeats(([previous], [current]) => previous === current))
            // Keep the latest state available even after the inputs complete.
            .compose(mounts$ => Stream.merge(mounts$, Stream.never()))
            .fold(
                ({ state, hasMounted }, [element, props]) => {
                    if (state.cropper) {
                        destroyCropper(state.cropper);
                    }
                    return {
                        state: createState(element, hasMounted ? props?.latest : props?.first),
                        hasMounted: hasMounted || element !== undefined
                    };
                },
                { state: createState(), hasMounted: false }
            )
            .map(({ state }) => state)
    );
};

const createState = (element?: HTMLImageElement, props?: Props): State => {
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

    const cropper = element && new Cropper(element, options);

    if (cropper) boundOrientationRequest(cropper);

    return { cropper, crop$, cropEnd$, cropMove$, cropStart$, zoom$ };
};
