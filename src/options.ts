import Cropper from "cropperjs";
import { Props } from "./interfaces";

export type CropperOptions = Cropper.Options & { checkOrientation: boolean };

export const toCropperOptions = (props: Props | null | undefined): CropperOptions => {
    const { wheelZoomRation, wheelZoomRatio = wheelZoomRation, checkOrientation = false, ...options } = props || {};

    return { ...options, ...(wheelZoomRatio === undefined ? {} : { wheelZoomRatio }), checkOrientation };
};
