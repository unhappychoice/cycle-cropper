import Cropper from "cropperjs";
import Stream from "xstream";
import { Actions } from "./intent";
import { Sinks } from "./interfaces";
import { toCropperOptions } from "./options";
import { boundOrientationRequest } from "./orientation";
import { observeSizingErrors } from "./replacement";

type EventSinks = Omit<Sinks, "DOM" | "cropper$" | "exportResult$">;

export interface State extends EventSinks {
    cropper?: Cropper;
}

export const model = (actions: Actions): Stream<State> =>
    Stream.combine(actions.onImageElementLoaded$.take(1), actions.onPropsLoaded$.take(1))
        .take(1)
        .map<State>(([element, props]) => {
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

            const cropper = new Cropper(element as HTMLImageElement, options);
            observeSizingErrors(cropper);
            boundOrientationRequest(cropper);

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
