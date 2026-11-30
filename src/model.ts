import Cropper from "cropperjs";
import Stream from "xstream";
import dropRepeats from "xstream/extra/dropRepeats";
import sampleCombine from "xstream/extra/sampleCombine";
import {Actions} from "./intent";
import {Props} from "./interfaces";
import {toCropperOptions} from "./options";

export interface State {
    cropper?: Cropper;
    crop$: Stream<object>;
    cropEnd$: Stream<object>;
    cropMove$: Stream<object>;
    cropStart$: Stream<object>;
    zoom$: Stream<object>;
}

export const model = (actions: Actions): Stream<State> => {
    const mount$ = actions.onImageElementLoaded$
        .take(1)
        .compose(sampleCombine(actions.onPropsLoaded$))
        .startWith(undefined);

    return Stream.combine(actions.onImageChanged$.startWith(undefined), mount$)
        .fold((state, [image, mount]) => {
            if (!mount) return state;
            if (!state.cropper) return createState(mount[0] as HTMLImageElement, mount[1], image);

            state.cropper.replace(image);
            return state;
        }, initialState())
        .compose(dropRepeats())
        // Keep the mounted cropper available to sinks subscribed after initialization.
        .compose(state$ => Stream.merge(state$, Stream.never<State>()))
        .remember();
};

const initialState = (): State => ({
    crop$: Stream.never(),
    cropEnd$: Stream.never(),
    cropMove$: Stream.never(),
    cropStart$: Stream.never(),
    zoom$: Stream.never()
});

const createState = (element: HTMLImageElement, props: Props, image?: string): State => {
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

    if (image !== undefined) element.src = image;
    const cropper = new Cropper(element, options);

    return { cropper, crop$, cropEnd$, cropMove$, cropStart$, zoom$ };
};
