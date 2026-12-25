import { DOMSource, VNode } from "@cycle/dom";
import Cropper from "cropperjs";
import Stream from "xstream";

export interface Sources {
    DOM: DOMSource;
    props$: Stream<Props | null | undefined>;
    image$: Stream<string>;
    aspectRatio$?: Stream<number>;
    export$?: Stream<unknown>;
    keyboard?: boolean;
}

export interface EventSinks {
    crop$: Stream<CropEvent>;
    cropEnd$: Stream<CropEndEvent>;
    cropMove$: Stream<CropMoveEvent>;
    cropStart$: Stream<CropStartEvent>;
    zoom$: Stream<ZoomEvent>;
}

export interface Sinks extends EventSinks {
    DOM: Stream<VNode>;
    cropper$: Stream<CropperInstance>;
    exportResult$: Stream<ExportResult>;
}

export type CropperInstance = {
    [Method in Exclude<keyof Cropper, "getData">]: Method extends "getCroppedCanvas"
        ? (options?: GetCroppedCanvasOptions) => HTMLCanvasElement | null
        : Method extends "getCanvasData" | "getCropBoxData" | "getImageData" | "getContainerData"
          ? () => Partial<ReturnType<Cropper[Method]>>
          : Cropper[Method] extends (...args: infer Args) => Cropper
            ? (...args: Args) => CropperInstance
            : Cropper[Method];
} & {
    /** Omits `rotate` when `rotatable` is false and `scaleX` and `scaleY` when `scalable` is false. */
    getData(rounded?: boolean): CropData;
};

type GetCroppedCanvasOptions = Omit<Cropper.GetCroppedCanvasOptions, "beforeDraw"> & {
    beforeDraw?: (this: CropperInstance, context: CanvasRenderingContext2D, canvas: HTMLCanvasElement) => void;
};

type CropTransform = "rotate" | "scaleX" | "scaleY";
type CropData = Omit<Cropper.Data, CropTransform> & Partial<Pick<Cropper.Data, CropTransform>>;
type CropperEventTarget = (EventTarget & { cropper: CropperInstance | undefined }) | null;
type ReadyEvent = Omit<CustomEvent<null>, "currentTarget"> & {
    currentTarget: CropperEventTarget;
};
type CropperErrorEvent = (Event | CustomEvent<unknown>) & {
    currentTarget: CropperEventTarget;
};

export interface CropEvent extends Omit<Cropper.CropEvent, "currentTarget" | "detail"> {
    currentTarget: CropperEventTarget;
    detail: CropData;
}

export interface CropStartEvent extends Omit<Cropper.CropStartEvent, "currentTarget"> {
    currentTarget: CropperEventTarget;
}

export interface CropMoveEvent extends Omit<Cropper.CropMoveEvent, "currentTarget"> {
    currentTarget: CropperEventTarget;
}

export interface CropEndEvent extends Omit<Cropper.CropEndEvent, "currentTarget" | "detail"> {
    currentTarget: CropperEventTarget;
    detail: Omit<Cropper.CropEndEvent["detail"], "originalEvent"> & {
        originalEvent: Cropper.CropEndEvent["detail"]["originalEvent"] | FocusEvent;
    };
}

export interface ZoomEvent extends Omit<Cropper.ZoomEvent, "currentTarget" | "detail"> {
    currentTarget: CropperEventTarget;
    detail: Omit<Cropper.ZoomEventData, "originalEvent"> & {
        originalEvent: Cropper.ZoomEventData["originalEvent"] | undefined;
    };
}

export type ExportResult =
    | { ok: true; blob: Blob }
    | { ok: false; reason: "not-ready" | "no-crop" | "encoding-failed" | "busy" | "pixel-budget-exceeded" };

type SinkEvents = "crop" | "cropend" | "cropmove" | "cropstart" | "zoom";

export interface Props extends Omit<Cropper.Options, SinkEvents | "ready" | "error" | "wheelZoomRatio"> {
    ready?(this: HTMLImageElement, event: ReadyEvent): void;
    error?(this: HTMLImageElement, event: CropperErrorEvent): void;
    wheelZoomRatio?: number | undefined;
    /** @deprecated Misspelled alias of `wheelZoomRatio`, kept for backward compatibility. */
    wheelZoomRation?: number;
}
