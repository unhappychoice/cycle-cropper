import Cropper from "cropperjs";
import { Props } from "./interfaces";

export const toCropperOptions = (props: Props | null | undefined): Cropper.Options => {
    const { wheelZoomRation, wheelZoomRatio = wheelZoomRation, checkOrientation = false, ...options } = props || {};

    return { ...options, ...(wheelZoomRatio === undefined ? {} : { wheelZoomRatio }), checkOrientation };
};
