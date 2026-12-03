import Cropper from "cropperjs";
import Stream from "xstream";
import flattenConcurrently from "xstream/extra/flattenConcurrently";
import sampleCombine from "xstream/extra/sampleCombine";
import { intent } from "./intent";
import { ExportResult, Sinks, Sources } from "./interfaces";
import { model } from "./model";
import { view } from "./view";

const MAX_PENDING_EXPORTS = 2;

export const CropperComponent = (sources: Sources): Sinks => {
    const actions = intent(sources);
    const state$ = model(actions);
    const vdom$ = view();

    const cropper$ = state$
        .map(state => state.cropper)
        .filter(cropper => cropper !== undefined)
        .remember();
    const crop$ = state$.map(state => state.crop$).flatten();
    const cropEnd$ = state$.map(state => state.cropEnd$).flatten();
    const cropMove$ = state$.map(state => state.cropMove$).flatten();
    const cropStart$ = state$.map(state => state.cropStart$).flatten();
    const zoom$ = state$.map(state => state.zoom$).flatten();
    const exportCrop = createExporter();
    const exports$ = (sources.export$ || Stream.empty())
        .compose(sampleCombine(state$))
        .map(([, state]) => exportCrop(state.cropper));
    // Deliver results only to the subscription cycle that accepted each request.
    const exportResult$ = Stream.of(exports$).map(flattenConcurrently).flatten();

    actions.onImageChanged$
        .compose(sampleCombine(state$))
        .addListener({ next: ([image, state]) => state.cropper && replaceImage(state.cropper, image) });

    return { DOM: vdom$, cropper$, crop$, cropEnd$, cropMove$, cropStart$, zoom$, exportResult$ };
};

const replaceImage = (cropper: Cropper, url: string): void => {
    // Cropper.js 1.7.0 clears the sizing callback without removing either image.
    const { sizing, sizingImage, image, disabled } = cropper as Cropper & {
        sizing?: boolean;
        sizingImage?: HTMLImageElement;
        image?: HTMLImageElement;
        disabled?: boolean;
    };
    cropper.replace(url);
    if (sizing && url && !disabled) {
        sizingImage?.remove();
        image?.remove();
    }
};

const createExporter = () => {
    let pending = 0;
    const finish = (result: ExportResult) => {
        pending--;
        return result;
    };
    return (cropper?: Cropper): Stream<ExportResult> => {
        if (pending >= MAX_PENDING_EXPORTS) {
            return Stream.of<ExportResult>({ ok: false, reason: "busy" });
        }
        pending++;
        return Stream.fromPromise(
            encodeCrop(cropper).then(finish, () => finish({ ok: false, reason: "encoding-failed" }))
        );
    };
};

const encodeCrop = (cropper?: Cropper): Promise<ExportResult> =>
    new Promise<ExportResult>(resolve => {
        const canvas = cropper?.getCroppedCanvas();
        if (!canvas) {
            resolve({ ok: false, reason: "not-ready" });
            return;
        }
        canvas.toBlob(
            blob => resolve(blob ? { ok: true, blob } : { ok: false, reason: "encoding-failed" }),
            "image/png"
        );
    });
