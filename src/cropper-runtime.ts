import type Cropper from "cropperjs";
import type { CropperOptions } from "./options";

export interface CropperRuntime extends Cropper {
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
    crossOrigin?: HTMLImageElement["crossOrigin"];
    crossOriginUrl: string;
    image?: HTMLImageElement | null;
    sizingImage?: HTMLImageElement;
    imageData?: Partial<Cropper.ImageData>;
    initialImageData?: Partial<Cropper.ImageData>;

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
    initialCanvasData: Cropper.CanvasData;
    initialCropBoxData: CropBox;

    pointers: Record<string, { startX: number; startY: number; endX: number; endY: number }>;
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
    initCanvas(): void;
    initCropBox(): void;
    render(): void;
    renderCanvas(changed: boolean, transformed: boolean): void;
    output(): void;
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

// Cropper.js skips pointer cleanup while disabled or unbound during replacement.
export const cancelGesture = (cropper: CropperRuntime): void => {
    if (cropper.cropping) {
        cropper.dragBox.classList.toggle("cropper-modal", cropper.cropped && !!cropper.options.modal);
    }
    cropper.pointers = {};
    cropper.action = "";
    cropper.cropping = false;
    cropper.cropBoxDragStartData = null;
    cropper.cropBoxDragStartAction = "";
};

export const guardGesture = (
    cropper: CropperRuntime | undefined,
    event: Pick<Event, "preventDefault">,
    deliver: () => void
): void => {
    // cancelGesture replaces the pointers even if a listener immediately re-enables the cropper.
    const pointers = cropper?.pointers;
    deliver();
    if (cropper?.pointers !== pointers) event.preventDefault();
};

export const rebaseCropBoxDrag = (cropper: CropperRuntime) => {
    if (!cropper.cropBoxDragStartData) return;
    // Cropper.js snapshots the box on the next move and measures displacement from the pointer start.
    cropper.cropBoxDragStartData = null;
    const { pointers } = cropper;
    Object.keys(pointers).forEach(key => {
        const pointer = pointers[key]!;
        pointer.startX = pointer.endX;
        pointer.startY = pointer.endY;
    });
};
