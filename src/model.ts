import Cropper from "cropperjs";
import Stream from "xstream";
import sampleCombine from "xstream/extra/sampleCombine";
import { Actions } from "./intent";
import { toCropperOptions } from "./options";

export interface State {
    cropper?: Cropper;
    replaceImage?: (image: string) => void;
    crop$: Stream<object>;
    cropEnd$: Stream<object>;
    cropMove$: Stream<object>;
    cropStart$: Stream<object>;
    zoom$: Stream<object>;
}

export const model = (actions: Actions): Stream<State> =>
    actions.onImageElementLoaded$
        .take(1)
        .compose(sampleCombine(actions.onPropsLoaded$))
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

    return { cropper, replaceImage };
};

const replaceCropperImage = (cropper: Cropper, url: string): void => {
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
