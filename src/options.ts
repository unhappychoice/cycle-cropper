import Cropper from "cropperjs";
import { Props } from "./interfaces";

type LifecycleCallbacks = "ready" | "error";
export type CropperOptions = Omit<Cropper.Options, LifecycleCallbacks> &
    Pick<Props, LifecycleCallbacks> & {
        checkOrientation: boolean;
        getPendingRatio?: () => number | undefined;
        applyPendingRatio?: () => void;
    };

export const toCropperOptions = (props: Props | null | undefined): CropperOptions => {
    const { wheelZoomRation, wheelZoomRatio = wheelZoomRation, checkOrientation = false, ...options } = props || {};

    if (isInfiniteRatio(options.aspectRatio)) options.aspectRatio = NaN;
    if (isInfiniteRatio(options.initialAspectRatio)) options.initialAspectRatio = NaN;

    return { ...options, ...(wheelZoomRatio === undefined ? {} : { wheelZoomRatio }), checkOrientation };
};

export const isInfiniteRatio = (ratio?: number): boolean => ratio === Infinity || ratio === -Infinity;
