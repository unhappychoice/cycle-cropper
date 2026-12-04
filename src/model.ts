import Cropper from "cropperjs";
import Stream from "xstream";
import { Actions } from "./intent";
import { Sinks } from "./interfaces";
import { toCropperOptions } from "./options";
import { boundOrientationRequest } from "./orientation";

type EventSinks = Omit<Sinks, "DOM" | "cropper$" | "exportResult$">;

export interface State extends EventSinks {
    cropper?: Cropper;
    replaceImage?: (image: string) => void;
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

            const { cropper, replaceImage } = createCropper(element as HTMLImageElement, options);

            return { cropper, replaceImage, crop$, cropEnd$, cropMove$, cropStart$, zoom$ };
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
