import Cropper from "cropperjs";
import Stream from "xstream";
import { Actions } from "./intent";
import { toCropperOptions } from "./options";

export interface State {
    cropper?: Cropper;
    isEmittingCrop?: boolean;
    crop$: Stream<object>;
    cropEnd$: Stream<object>;
    cropMove$: Stream<object>;
    cropStart$: Stream<object>;
    zoom$: Stream<object>;
}

export const model = (actions: Actions): Stream<State> =>
    Stream.combine(actions.onImageElementLoaded$.take(1), actions.onPropsLoaded$.take(1))
        .take(1)
        .map(([element, props]) => {
            const crop$ = Stream.never();
            const cropEnd$ = Stream.never();
            const cropMove$ = Stream.never();
            const cropStart$ = Stream.never();
            const zoom$ = Stream.never();

            let cropDepth = 0;
            const crop = (e: CustomEvent) => {
                cropDepth++;
                try {
                    crop$.shamefullySendNext(e);
                } finally {
                    cropDepth--;
                }
            };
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

            const cropper = new Cropper(element as HTMLImageElement, options);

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
