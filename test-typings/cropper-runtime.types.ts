import type { CropperInstance } from "..";
import type { DOMCropper } from "../dist/dom-cropper";
import type { createCropper } from "../dist/cropper";

declare const dom: DOMCropper;
declare const mounted: ReturnType<typeof createCropper>["cropper"];
declare const publicCropper: CropperInstance;

// @ts-expect-error The clone may be missing before loading or after cleanup.
dom.image.classList.remove("cropper-hide");
dom.image = null;
delete dom.image;

// @ts-expect-error Mounted instances can still be waiting for a clone.
mounted.image.remove();
if (mounted.image) mounted.image.remove();

// @ts-expect-error Clone management is internal to the adapter.
publicCropper.image?.remove();
