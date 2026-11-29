import Stream from "xstream";
import {intent} from "./intent";
import {Sinks, Sources} from "./interfaces";
import {model} from "./model";
import {view} from "./view";

let nextImageId = 0;

export const CropperComponent = (sources: Sources): Sinks => {
    const imageSelector = `#cropper-image-${++nextImageId}`;
    const actions = intent(sources, imageSelector);
    const state$ = model(actions);
    const vdom$ = view(imageSelector);

    const cropper$ = state$.map(state => state.cropper);
    const crop$ = state$.map(state => state.crop$).flatten();
    const cropEnd$ = state$.map(state => state.cropEnd$).flatten();
    const cropMove$ = state$.map(state => state.cropMove$).flatten();
    const cropStart$ = state$.map(state => state.cropStart$).flatten();
    const zoom$ = state$.map(state => state.zoom$).flatten();

    Stream.combine(state$, actions.onImageChanged$)
        .addListener({ next: ([state, image]) => state.cropper && state.cropper.replace(image) });

    return { DOM: vdom$, cropper$, crop$, cropEnd$, cropMove$, cropStart$, zoom$ } as Sinks;
};
