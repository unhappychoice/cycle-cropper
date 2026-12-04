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
    replaceImage?: (image: string) => void;
}

export const model = (actions: Actions, disposed$: Stream<void>): Stream<State> => {
    // Let a shared synchronous props stream complete for each sibling subscription.
    const firstProps$ = actions.onPropsLoaded$
        .fold<{ props: Props | null | undefined } | undefined>((first, props) => first ?? { props }, undefined)
        .filter(first => first !== undefined);
    const mount$ = Stream.combine(actions.onImageElementLoaded$.take(1), firstProps$).take(1);
    // Clear any URL buffered before mount when the image subscription is disposed.
    const image$ = Stream.merge<string | undefined>(
        actions.onImageChanged$.endWhen(disposed$).map<string | undefined>(image => image),
        disposed$.map<string | undefined>(() => undefined)
    ).startWith(undefined);

    return (
        Stream.combine(image$, mount$)
            .fold((state, [image, mount]) => {
                if (!state.replaceImage) return createState(mount[0] as HTMLImageElement, mount[1].props, image);

                if (image !== undefined) state.replaceImage(image);
                return state;
            }, initialState())
            .compose(dropRepeats())
            // Keep the mounted cropper available to sinks subscribed after initialization.
            .compose(state$ => Stream.merge(state$, Stream.never<State>()))
            .remember()
    );
};

const initialState = (): State => ({
    crop$: Stream.never(),
    cropEnd$: Stream.never(),
    cropMove$: Stream.never(),
    cropStart$: Stream.never(),
    zoom$: Stream.never()
});

const createState = (element: HTMLImageElement, props: Props | null | undefined, image?: string): State => {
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

    if (image !== undefined) element.src = image;
    const { cropper, replaceImage } = createCropper(element, options);
    return { cropper, replaceImage, crop$, cropEnd$, cropMove$, cropStart$, zoom$ };
};

const createCropper = (element: HTMLImageElement, options: Cropper.Options) => {
    const { error } = options;
    let pendingImages: string[] | undefined;

    const cropper = new Cropper(element, {
        ...options,
        error:
            typeof error === "function"
                ? function (this: HTMLImageElement, event) {
                      if (!pendingImages) {
                          const images: string[] = [];
                          pendingImages = images;
                          // Cropper stops the failed load after dispatching the error event.
                          queueMicrotask(() => {
                              pendingImages = undefined;
                              images.forEach(replaceImage);
                          });
                      }
                      error.call(this, event);
                  }
                : error
    });

    const replaceImage = (image: string) => {
        if (pendingImages) {
            pendingImages.push(image);
        } else {
            replaceCropperImage(cropper, image);
        }
    };

    boundOrientationRequest(cropper);
    return { cropper, replaceImage };
};

const replaceCropperImage = (cropper: Cropper, url: string): void => {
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
