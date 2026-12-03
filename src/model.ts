import Cropper from "cropperjs";
import Stream from "xstream";
import dropRepeats from "xstream/extra/dropRepeats";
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
    const imageElementWithProps$ = Stream.combine(
        actions.onImageElementLoaded$.take(1),
        actions.onPropsLoaded$.take(1)
    ).take(1);

    // Keep the initialized state available after a finite image stream completes.
    const image$ = Stream.merge(actions.onImageChanged$, Stream.never<string>())
        .filter(image => !!image)
        .startWith("");

    return Stream.combine(image$, imageElementWithProps$)
        .fold(
            (state, [image, [element, props]]) => {
                if (state.cropper) {
                    replaceImage(state.cropper, image);
                    return state;
                }

                if (!image && props?.data) {
                    return state;
                }

                if (image) {
                    element.setAttribute("src", image);
                }
                return createState(element, props);
            },
            {
                crop$: Stream.never(),
                cropEnd$: Stream.never(),
                cropMove$: Stream.never(),
                cropStart$: Stream.never(),
                cropper: undefined,
                zoom$: Stream.never()
            } as State
        )
        .compose(dropRepeats())
        .remember();
};

const createState = (element: HTMLImageElement | HTMLCanvasElement, props: Props | null | undefined): State => {
    const crop$ = Stream.never<object>();
    const cropEnd$ = Stream.never<object>();
    const cropMove$ = Stream.never<object>();
    const cropStart$ = Stream.never<object>();
    const zoom$ = Stream.never<object>();

    const options = {
        ...toCropperOptions(props),
        crop: (e: CustomEvent) => crop$.shamefullySendNext(e),
        cropend: (e: CustomEvent) => cropEnd$.shamefullySendNext(e),
        cropmove: (e: CustomEvent) => cropMove$.shamefullySendNext(e),
        cropstart: (e: CustomEvent) => cropStart$.shamefullySendNext(e),
        zoom: (e: CustomEvent) => zoom$.shamefullySendNext(e)
    };

    const cropper = new Cropper(element as HTMLImageElement, options);
    return { cropper, crop$, cropEnd$, cropMove$, cropStart$, zoom$ };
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
