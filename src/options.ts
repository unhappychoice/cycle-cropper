import Cropper from "cropperjs";
import { Props } from "./interfaces";

type LifecycleCallbacks = "ready" | "error";
export type CropperOptions = Omit<Cropper.Options, LifecycleCallbacks> &
    Pick<Props, LifecycleCallbacks> & {
        checkOrientation: boolean;
        getSelectedRatio?: () => number | undefined;
        applyPendingRatio?: () => void;
    };

export const toCropperOptions = (props: Props | null | undefined): CropperOptions => {
    const { wheelZoomRation, wheelZoomRatio = wheelZoomRation, checkOrientation = false, ...options } = props || {};

    return { ...options, ...(wheelZoomRatio === undefined ? {} : { wheelZoomRatio }), checkOrientation };
};
