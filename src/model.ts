import Cropper from "cropperjs";
import Stream from "xstream";
import sampleCombine from "xstream/extra/sampleCombine";
import { Actions } from "./intent";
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
    let latestImage: string | undefined;
    const state$ = Stream.combine(actions.onImageElementLoaded$.take(1), actions.onPropsLoaded$.take(1))
        .take(1)
        .map(([element, props]) => {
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

            const imageElement = element as HTMLImageElement;
            if (latestImage !== undefined) {
                imageElement.src = latestImage;
            }
            const cropper = new Cropper(imageElement, options);

            return { cropper, crop$, cropEnd$, cropMove$, cropStart$, zoom$ };
        })
        // Keep the mounted cropper available to sinks subscribed after initialization.
        .compose(state$ => Stream.merge(state$, Stream.never<State>()))
        .startWith({
            crop$: Stream.never(),
            cropEnd$: Stream.never(),
            cropMove$: Stream.never(),
            cropStart$: Stream.never(),
            cropper: undefined,
            zoom$: Stream.never()
        });

    actions.onImageChanged$.compose(sampleCombine(state$)).addListener({
        next: ([image, state]) => {
            latestImage = image;
            if (state.cropper) {
                replaceImage(state.cropper, image);
            }
        }
    });

    return state$;
};

const replaceImage = (cropper: Cropper, url: string): void => {
    // Cropper.js 1.7.0 clears the sizing callback without removing either image.
    const { sizing, sizingImage, image, disabled } = cropper as Cropper & {
        sizing?: boolean;
        sizingImage?: HTMLImageElement;
        image?: HTMLImageElement;
        disabled?: boolean;
    };
    cropper.replace(url);
    if (sizing && url && !disabled) {
        sizingImage?.remove();
        image?.remove();
    }
};
