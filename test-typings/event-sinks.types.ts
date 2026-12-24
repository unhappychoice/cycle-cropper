import { CropEndEvent, CropperComponent, EventSinks, Props, Sources } from "..";
import Cropper from "cropperjs";
import { Stream } from "xstream";

declare const sources: Sources;
const sinks = CropperComponent(sources);

export const events: EventSinks = {
    crop$: sinks.crop$,
    cropEnd$: sinks.cropEnd$,
    cropMove$: sinks.cropMove$,
    cropStart$: sinks.cropStart$,
    zoom$: sinks.zoom$
};

export const canvasWidth$: Stream<number | undefined> = sinks.cropper$.map(
    cropper =>
        cropper.getCroppedCanvas({
            width: 100,
            fillColor: "#fff",
            beforeDraw(context, canvas) {
                context.fillRect(0, 0, canvas.width, this.getData().height);
                // @ts-expect-error Canvas options are not properties of the cropper instance.
                context.fillStyle = this.fillColor ?? "#fff";
            }
        })?.width
);

// @ts-expect-error The cropped canvas can be unavailable.
sinks.cropper$.map(cropper => cropper.getCroppedCanvas().width);

// @ts-expect-error Chaining a Cropper method preserves the nullable canvas type.
sinks.cropper$.map(cropper => cropper.reset().getCroppedCanvas().width);

export const defaultOrientationProps: Props = {};
// @ts-expect-error Omit the optional orientation setting to use its default.
export const undefinedOrientationProps: Props = { checkOrientation: undefined };

export const legacyZoom: Props = { wheelZoomRation: 0.35, wheelZoomRatio: undefined };
// @ts-expect-error A defined wheel zoom ratio must be a number.
export const invalidZoom: Props = { wheelZoomRatio: "0.35" };

export const cropWidth$: Stream<number> = sinks.crop$.map(event => event.detail.width);
export const cropHeight$: Stream<number> = sinks.crop$.map(event => event.detail.height);
export const cropEndAction$: Stream<Cropper.Action> = sinks.cropEnd$.map(event => event.detail.action);
export const cropEnd$: Stream<CropEndEvent> = sinks.cropEnd$;
export const cropEndRelatedTarget$: Stream<EventTarget | null | undefined> = cropEnd$.map(
    ({ detail: { originalEvent } }) => (originalEvent instanceof FocusEvent ? originalEvent.relatedTarget : undefined)
);
export const blurOriginalEvent: CropEndEvent["detail"]["originalEvent"] = new FocusEvent("blur");

// @ts-expect-error Touch events do not have a relatedTarget.
cropEnd$.map(event => event.detail.originalEvent.relatedTarget);

export const cropMoveAction$: Stream<Cropper.Action> = sinks.cropMove$.map(event => event.detail.action);
export const cropStartAction$: Stream<Cropper.Action> = sinks.cropStart$.map(event => event.detail.action);
export const zoomRatio$: Stream<number> = sinks.zoom$.map(event => event.detail.ratio);
export const zoomOldRatio$: Stream<number> = sinks.zoom$.map(event => event.detail.oldRatio);
export const zoomEventType$: Stream<string | undefined> = sinks.zoom$.map(event => event.detail.originalEvent?.type);

sinks.crop$.map(event => {
    // @ts-expect-error The current target is only available during event dispatch.
    event.currentTarget.cropper?.getCropBoxData();
    // @ts-expect-error Destroying the cropper clears it during dispatch.
    event.currentTarget?.cropper.getCropBoxData();
    // @ts-expect-error Crop box geometry can be missing without a selection.
    event.currentTarget?.cropper?.getCropBoxData().width.toFixed();
    return event.currentTarget?.cropper?.getCropBoxData().width?.toFixed();
});

sinks.cropStart$.map(event => {
    // @ts-expect-error The current target is only available during event dispatch.
    event.currentTarget.cropper?.getCropBoxData();
    // @ts-expect-error Destroying the cropper clears it during dispatch.
    event.currentTarget?.cropper.getCropBoxData();
    // @ts-expect-error Crop box geometry can be missing without a selection.
    event.currentTarget?.cropper?.getCropBoxData().width.toFixed();
    return event.currentTarget?.cropper?.getCropBoxData().width?.toFixed();
});

sinks.cropMove$.map(event => {
    // @ts-expect-error The current target is only available during event dispatch.
    event.currentTarget.cropper?.getCropBoxData();
    // @ts-expect-error Destroying the cropper clears it during dispatch.
    event.currentTarget?.cropper.getCropBoxData();
    // @ts-expect-error Crop box geometry can be missing without a selection.
    event.currentTarget?.cropper?.getCropBoxData().width.toFixed();
    return event.currentTarget?.cropper?.getCropBoxData().width?.toFixed();
});

sinks.cropEnd$.map(event => {
    // @ts-expect-error The current target is only available during event dispatch.
    event.currentTarget.cropper?.getCropBoxData();
    // @ts-expect-error Destroying the cropper clears it during dispatch.
    event.currentTarget?.cropper.getCropBoxData();
    // @ts-expect-error Crop box geometry can be missing without a selection.
    event.currentTarget?.cropper?.getCropBoxData().width.toFixed();
    return event.currentTarget?.cropper?.getCropBoxData().width?.toFixed();
});

sinks.zoom$.map(event => {
    // @ts-expect-error The current target is only available during event dispatch.
    event.currentTarget.cropper?.getCropBoxData();
    // @ts-expect-error Destroying the cropper clears it during dispatch.
    event.currentTarget?.cropper.getCropBoxData();
    // @ts-expect-error Crop box geometry can be missing without a selection.
    event.currentTarget?.cropper?.getCropBoxData().width.toFixed();
    return event.currentTarget?.cropper?.getCropBoxData().width?.toFixed();
});

sinks.cropper$.map(cropper => {
    const { naturalWidth } = cropper.getCanvasData();
    const { width } = cropper.getCropBoxData();
    // @ts-expect-error Canvas geometry can be missing while the image loads.
    naturalWidth.toFixed();
    // @ts-expect-error Crop box geometry can be missing without a selection.
    width.toFixed();
    // @ts-expect-error Fluent methods preserve the sink type after clearing the selection.
    cropper.clear().getCropBoxData().width.toFixed();
    return [naturalWidth?.toFixed(), width === undefined ? undefined : width.toFixed()];
});

sinks.cropper$.map(cropper => {
    const { naturalWidth } = cropper.getImageData();
    const { width } = cropper.getContainerData();
    // @ts-expect-error Image dimensions can be missing before sizing.
    naturalWidth.toFixed();
    // @ts-expect-error Container dimensions can be missing before readiness.
    width.toFixed();
    return [naturalWidth?.toFixed(), width === undefined ? undefined : width.toFixed()];
});

type CropDetail = Parameters<typeof sinks.crop$.shamefullySendNext>[0]["detail"];
export const cropDetail: CropDetail = { x: 0, y: 0, width: 100, height: 80 };

sinks.cropper$.map(cropper => {
    const { x, y, width, height, rotate, scaleX, scaleY } = cropper.getData(true);
    // @ts-expect-error Rotation can be disabled.
    rotate.toFixed();
    // @ts-expect-error Horizontal scaling can be disabled.
    scaleX.toFixed();
    // @ts-expect-error Vertical scaling can be disabled.
    scaleY.toFixed();
    return [x.toFixed(), y.toFixed(), width.toFixed(), height.toFixed(), rotate ?? 0, scaleX ?? 1, scaleY ?? 1];
});

sinks.crop$.map(event => {
    const { rotate, scaleX, scaleY } = event.detail;
    // @ts-expect-error Rotation can be disabled.
    rotate.toFixed();
    // @ts-expect-error Horizontal scaling can be disabled.
    scaleX.toFixed();
    // @ts-expect-error Vertical scaling can be disabled.
    scaleY.toFixed();
    return [rotate ?? 0, scaleX ?? 1, scaleY ?? 1];
});

// @ts-expect-error Programmatic zoom does not supply an original event.
sinks.zoom$.map(event => event.detail.originalEvent.type);

// @ts-expect-error The zoom detail does not contain crop dimensions.
sinks.zoom$.map(event => event.detail.width);

type ImageLoadErrorEvent = Parameters<NonNullable<Props["error"]>>[0];
type ErrorDetail = Extract<ImageLoadErrorEvent, CustomEvent<unknown>>["detail"];
export const errorDetail: ErrorDetail = new Error("Image loading failed");

export const lifecycleProps: Props = {
    ready(event) {
        // @ts-expect-error Cropper options are not properties of the source image.
        this.autoCropArea?.toFixed();
        event satisfies CustomEvent;
        const detail: null = event.detail;
        // @ts-expect-error The ready event has no crop dimensions.
        event.detail.width.toFixed();
        // @ts-expect-error The current target is only available during event dispatch.
        event.currentTarget.cropper?.getCropBoxData();
        // @ts-expect-error Destroying the cropper clears it during dispatch.
        event.currentTarget?.cropper.getCropBoxData();
        // @ts-expect-error Crop box geometry can be missing without a selection.
        event.currentTarget?.cropper?.getCropBoxData().width.toFixed();
        // @ts-expect-error The cropped canvas can be unavailable.
        event.currentTarget?.cropper?.getCroppedCanvas().width.toFixed();
        return [
            this.src,
            this.naturalWidth,
            detail,
            event.currentTarget?.cropper?.getCropBoxData().width?.toFixed(),
            event.currentTarget?.cropper?.getCroppedCanvas()?.width
        ];
    },
    error(event) {
        // @ts-expect-error Cropper options are not properties of the source image.
        this.autoCropArea?.toFixed();
        // @ts-expect-error Native image errors have no detail.
        void event.detail;
        // @ts-expect-error Native image errors cannot be initialized as custom events.
        event.initCustomEvent("error", false, false, null);
        if (event instanceof CustomEvent) {
            event.initCustomEvent("error", false, false, event.detail);
        }
        // @ts-expect-error The current target is only available during event dispatch.
        event.currentTarget.cropper?.getCropBoxData();
        // @ts-expect-error Destroying the cropper clears it during dispatch.
        event.currentTarget?.cropper.getCropBoxData();
        // @ts-expect-error Crop box geometry can be missing after a load error.
        event.currentTarget?.cropper?.getCropBoxData().width.toFixed();
        // @ts-expect-error The cropped canvas can be unavailable.
        event.currentTarget?.cropper?.getCroppedCanvas().width.toFixed();
        return [
            this.src,
            this.naturalWidth,
            event.currentTarget?.cropper?.getCropBoxData().width?.toFixed(),
            event.currentTarget?.cropper?.getCroppedCanvas()?.width
        ];
    }
};
