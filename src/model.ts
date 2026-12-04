import Cropper from "cropperjs";
import Stream from "xstream";
import dropRepeats from "xstream/extra/dropRepeats";
import { Actions } from "./intent";
import { Props, Sinks } from "./interfaces";
import { toCropperOptions } from "./options";
import { boundOrientationRequest } from "./orientation";

type EventSinks = Omit<Sinks, "DOM" | "cropper$" | "exportResult$">;

export interface State extends EventSinks {
    cropper?: Cropper;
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

                if (props?.data) {
                    if (!image) return state;
                    element.setAttribute("src", image);
                    return createState(element, props);
                }

                const mounted = createState(element, props);
                if (image) replaceImage(mounted.cropper, image);
                return mounted;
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

const createState = (
    element: HTMLImageElement | HTMLCanvasElement,
    props: Props | null | undefined
): State & { cropper: Cropper } => {
    const crop$ = Stream.never<Cropper.CropEvent>();
    const cropEnd$ = Stream.never<Cropper.CropEndEvent>();
    const cropMove$ = Stream.never<Cropper.CropMoveEvent>();
    const cropStart$ = Stream.never<Cropper.CropStartEvent>();
    const zoom$ = Stream.never<Cropper.ZoomEvent>();

    const options = {
        ...toCropperOptions(props),
        crop: (e: Cropper.CropEvent) => crop$.shamefullySendNext(e),
        cropend: (e: Cropper.CropEndEvent) => cropEnd$.shamefullySendNext(e),
        cropmove: (e: Cropper.CropMoveEvent) => cropMove$.shamefullySendNext(e),
        cropstart: (e: Cropper.CropStartEvent) => cropStart$.shamefullySendNext(e),
        zoom: (e: Cropper.ZoomEvent) => zoom$.shamefullySendNext(e)
    };

    const cropper = new Cropper(element as HTMLImageElement, options);
    boundOrientationRequest(cropper);
    return { cropper, crop$, cropEnd$, cropMove$, cropStart$, zoom$ };
};

const replaceImage = (cropper: Cropper, url: string): void => {
    // Cropper.js 1.7.0 clears the sizing callback without removing either image.
    const instance = cropper as Cropper & {
        sizing?: boolean;
        sizingImage?: HTMLImageElement;
        image?: HTMLImageElement | null;
        disabled?: boolean;
    };
    const { sizing, sizingImage, image, disabled } = instance;
    try {
        cropper.replace(url);
        if (url && !disabled) boundOrientationRequest(cropper);
    } catch {
        // Keep listening for image selections after a failed replacement.
    } finally {
        if (sizing && url && !disabled) {
            sizingImage?.remove();
            image?.remove();
            // A failed load leaves Cropper pointing at the removed clone.
            if (instance.image === image) {
                instance.image = null;
            }
        }
    }
};
