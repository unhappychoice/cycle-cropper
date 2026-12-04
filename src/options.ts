import Cropper from "cropperjs";
import { Props } from "./interfaces";

export const toCropperOptions = (props: Props | null | undefined): Cropper.Options => {
    const { wheelZoomRation, checkOrientation = false, ...options } = props || {};

    return { ...legacyWheelZoomRatio(wheelZoomRation), ...options, checkOrientation };
};

const legacyWheelZoomRatio = (wheelZoomRation?: number): Cropper.Options =>
    wheelZoomRation === undefined ? {} : { wheelZoomRatio: wheelZoomRation };
