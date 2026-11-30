import {CropperComponent, Sources} from "..";
import {Stream} from "xstream";

declare const sources: Sources;
const sinks = CropperComponent(sources);

export const cropWidth$: Stream<number> = sinks.crop$.map(event => event.detail.width);
export const cropEndAction$: Stream<string> = sinks.cropEnd$.map(event => event.detail.action);
export const cropMoveAction$: Stream<string> = sinks.cropMove$.map(event => event.detail.action);
export const cropStartAction$: Stream<string> = sinks.cropStart$.map(event => event.detail.action);
export const zoomRatio$: Stream<number> = sinks.zoom$.map(event => event.detail.ratio);

// @ts-expect-error The zoom detail does not contain crop dimensions.
sinks.zoom$.map(event => event.detail.width);
