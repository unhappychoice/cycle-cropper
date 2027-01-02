import type { CropperInstance } from "..";
import type { DOMCropper } from "../dist/dom-cropper";
import type { createCropper } from "../dist/cropper";

declare const dom: DOMCropper;
declare const mounted: ReturnType<typeof createCropper>["cropper"];
declare const publicCropper: CropperInstance;

dom.clear().zoomTo(2, { x: 0, y: 0 }).crop().resize();

// @ts-expect-error The clone may be missing before loading or after cleanup.
dom.image.classList.remove("cropper-hide");
dom.image = null;
delete dom.image;

// @ts-expect-error Mounted instances can still be waiting for a clone.
mounted.image.remove();
if (mounted.image) mounted.image.remove();

// @ts-expect-error Clone management is internal to the adapter.
publicCropper.image?.remove();

// @ts-expect-error Canvas dimensions are unavailable while loading.
mounted.getCanvasData().naturalWidth.toFixed();
// @ts-expect-error Image dimensions are unavailable while loading.
dom.getImageData().naturalHeight.toFixed();
// @ts-expect-error Container dimensions are unavailable before the first render.
mounted.getContainerData().width.toFixed();
// @ts-expect-error Clearing the selection leaves no crop box.
dom.clear().getCropBoxData().left.toFixed();

const { naturalWidth } = mounted.getCanvasData();
if (naturalWidth !== undefined) naturalWidth.toFixed();
