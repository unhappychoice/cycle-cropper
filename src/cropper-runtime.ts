import type Cropper from "cropperjs";
import type { CropperMethod } from "./cropper-methods";
import type { CropperOptions } from "./options";

type RuntimeMethods = {
    [Method in keyof Cropper]: CropperMethod<Method, CropperRuntime>;
};

export interface CropperRuntime extends RuntimeMethods {
    enable(): this;

    element: HTMLImageElement;
    options: Required<Pick<Cropper.Options, "viewMode" | "dragMode" | "aspectRatio" | "initialAspectRatio">> &
        CropperOptions;

    ready: boolean;
    disabled: boolean;
    cropped: boolean;
    sizing: boolean;
    sized: boolean;
    reloading: boolean;

    url: string;
    crossOrigin?: string;
    crossOriginUrl: string;
    image?: HTMLImageElement | null;
    sizingImage?: HTMLImageElement;
    imageData?: Partial<Cropper.ImageData>;

    container: HTMLElement;
    cropper: HTMLElement;
    canvas: HTMLElement;
    dragBox: HTMLElement;
    cropBox: HTMLElement;
    viewBox: HTMLElement;
    face: HTMLElement;
    viewBoxImage: HTMLImageElement;
    containerData: Cropper.ContainerData;
    cropBoxData: CropBox;

    pointers: Record<number, unknown>;
    action: string;
    cropping: boolean;
    cropBoxDragStartData: Cropper.CropBoxData | null;
    cropBoxDragStartAction: string;

    load(url: string): void;
    read(buffer: ArrayBuffer): void;
    clone(): void;
    start(): void;
    stop(): void;
    uncreate(): void;
    bind(): void;
    render(): void;
    preview(): void;
}

// Cropper.js 1.7.0 keeps the effective limits alongside its crop box geometry.
type CropBox = Cropper.CropBoxData & {
    minLeft: number;
    maxLeft: number;
    minTop: number;
    maxTop: number;
    minWidth: number;
    maxWidth: number;
    minHeight: number;
    maxHeight: number;
};
