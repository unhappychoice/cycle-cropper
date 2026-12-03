import Cropper from "cropperjs";
import Stream from "xstream";
import dropRepeats from "xstream/extra/dropRepeats";
import { destroyCropper } from "./cropper";
import { Actions } from "./intent";
import { Props } from "./interfaces";
import { toCropperOptions } from "./options";

export interface State {
    cropper?: Cropper;
    crop$: Stream<object>;
    cropEnd$: Stream<object>;
    cropMove$: Stream<object>;
    cropStart$: Stream<object>;
    zoom$: Stream<object>;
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
    const crop$ = Stream.never();
    const cropEnd$ = Stream.never();
    const cropMove$ = Stream.never();
    const cropStart$ = Stream.never();
    const zoom$ = Stream.never();

    const crop = (e: CustomEvent) => crop$.shamefullySendNext(e);
    const cropend = (e: CustomEvent) => cropEnd$.shamefullySendNext(e);
    const cropmove = (e: CustomEvent) => cropMove$.shamefullySendNext(e);
    const cropstart = (e: CustomEvent) => cropStart$.shamefullySendNext(e);
    const zoom = (e: CustomEvent) => zoom$.shamefullySendNext(e);

    const options = {
        ...toCropperOptions(props),
        crop,
        cropend,
        cropmove,
        cropstart,
        zoom
    };

    const cropper = element && new Cropper(element, options);

    return { cropper, crop$, cropEnd$, cropMove$, cropStart$, zoom$ };
};
