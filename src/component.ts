import Stream from "xstream";
import flattenConcurrently from "xstream/extra/flattenConcurrently";
import sampleCombine from "xstream/extra/sampleCombine";
import { cropperRoots } from "./cropper-preview";
import { createExporter } from "./exporter";
import { intent } from "./intent";
import { CropperInstance, EventSinks, ExportResult, Sinks, Sources } from "./interfaces";
import { model, State } from "./model";
import { createMountedStream, MountedValue } from "./mounted-stream";
import { keyboardHooks, view } from "./view";

let nextImageId = 0;

export const CropperComponent = (sources: Sources): Sinks & { dispose(): void } => {
    const imageSelector = `#cropper-image-${++nextImageId}`;
    const imageElement$ = Stream.never<HTMLImageElement | undefined>();
    const actions = intent(sources, imageElement$.startWith(undefined));
    const disposed$ = Stream.never<void>();
    const { state$, isDisposed, isMounted, handleCropKey, dispose: disposeModel } = model(actions);
    let source: HTMLImageElement | undefined;
    const setSource = (element?: HTMLImageElement) => {
        if (source) cropperRoots.delete(source);
        source = element;
        if (source) cropperRoots.add(source);
    };
    // Invalidation can arrive during delivery of the original mount.
    const currentState = ({ cropper }: State) => cropper === undefined || isMounted(cropper);
    const keyboard = sources.keyboard
        ? keyboardHooks(handleCropKey, state$.filter(currentState), isDisposed)
        : undefined;
    const vdom$ = view(
        imageSelector,
        element => {
            if (isDisposed()) return;
            setSource(element);
            imageElement$.shamefullySendNext(element);
        },
        keyboard
    );

    const cropper$ = createMountedStream(
        state$
            .filter(currentState)
            .map<MountedValue<CropperInstance>>(({ cropper }) =>
                cropper === undefined ? undefined : { value: cropper, isCurrent: () => isMounted(cropper) }
            )
            .remember(),
        isDisposed
    );
    const currentEvent = <T>(select: (events: EventSinks) => Stream<T>) =>
        state$.filter(currentState).map(select).flatten();
    const crop$ = currentEvent(state => state.crop$);
    const cropEnd$ = currentEvent(state => state.cropEnd$);
    const cropMove$ = currentEvent(state => state.cropMove$);
    const cropStart$ = currentEvent(state => state.cropStart$);
    const zoom$ = currentEvent(state => state.zoom$);
    const exportCrop = createExporter();
    const exports$ = (sources.export$ || Stream.empty())
        .endWhen(disposed$)
        .compose(sampleCombine(state$.filter(currentState)))
        .filter(() => !isDisposed())
        .map(([, state]) => exportCrop(state.cropper));
    // Deliver results only to the subscription cycle that accepted each request.
    const exportResult$ = Stream.of(exports$)
        .map(requests$ => (isDisposed() ? Stream.empty<ExportResult>() : flattenConcurrently(requests$)))
        .flatten();

    state$.addListener({});

    const dispose = () => {
        if (isDisposed()) return;
        keyboard?.destroy();
        disposeModel();
        setSource(undefined);
        disposed$.shamefullySendNext();
    };

    return { DOM: vdom$, cropper$, crop$, cropEnd$, cropMove$, cropStart$, zoom$, exportResult$, dispose };
};
