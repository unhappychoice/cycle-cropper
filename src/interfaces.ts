import { DOMSource, VNode } from "@cycle/dom";
import Cropper from "cropperjs";
import Stream from "xstream";

export interface Sources {
    DOM: DOMSource;
    props$: Stream<Props | null | undefined>;
    image$: Stream<string>;
    aspectRatio$?: Stream<number>;
    export$?: Stream<unknown>;
}

export interface Sinks {
    DOM: Stream<VNode>;
    cropper$: Stream<Cropper>;
    crop$: Stream<CropEvent>;
    cropEnd$: Stream<Cropper.CropEndEvent>;
    cropMove$: Stream<Cropper.CropMoveEvent>;
    cropStart$: Stream<Cropper.CropStartEvent>;
    zoom$: Stream<ZoomEvent>;
    exportResult$: Stream<ExportResult>;
}

type CropTransform = "rotate" | "scaleX" | "scaleY";

export interface CropEvent extends Omit<Cropper.CropEvent, "detail"> {
    detail: Omit<Cropper.Data, CropTransform> & Partial<Pick<Cropper.Data, CropTransform>>;
}

export interface ZoomEvent extends Omit<Cropper.ZoomEvent, "detail"> {
    detail: Omit<Cropper.ZoomEventData, "originalEvent"> & {
        originalEvent: Cropper.ZoomEventData["originalEvent"] | undefined;
    };
}

export type ExportResult =
    | { ok: true; blob: Blob }
    | { ok: false; reason: "not-ready" | "no-crop" | "encoding-failed" | "busy" | "pixel-budget-exceeded" };

type HandledEvents = "crop" | "cropend" | "cropmove" | "cropstart" | "zoom";

export interface Props extends Omit<Cropper.Options, HandledEvents> {
    /** @deprecated Misspelled alias of `wheelZoomRatio`, kept for backward compatibility. */
    wheelZoomRation?: number;
}
