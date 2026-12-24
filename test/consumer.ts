import { VNode, makeDOMDriver } from "@cycle/dom";
import { setupReusable } from "@cycle/run";
import { CropperComponent, Props, Sinks, Sources } from "cycle-cropper";
import xs from "xstream";

// @ts-expect-error Omit checkOrientation to use the default.
export const undefinedOrientationProps: Props = { checkOrientation: undefined };

export const setupConsumer = (inputs?: Omit<Sources, "DOM">) => {
    const {
        sources: { DOM },
        run,
        dispose: disposeDrivers
    } = setupReusable({ DOM: makeDOMDriver("#app") });
    const sources: Sources = {
        DOM,
        image$: xs.never(),
        props$: xs.of<Props | null | undefined>({}),
        export$: DOM.select(".save")
            .events("click")
            .map<unknown>(() => undefined),
        ...inputs
    };
    const { dispose, ...streams } = CropperComponent(sources);
    const sinks: Sinks = streams;
    const vnodes: xs<VNode> = sinks.DOM;
    const uploadBody$ = sinks.exportResult$
        .filter(result => result.ok === true)
        .map(result => {
            const body = new FormData();
            body.append("avatar", result.blob, "avatar.png");
            return body;
        });
    const exportError$ = sinks.exportResult$.filter(result => result.ok === false).map(result => result.reason);
    return {
        run: () => run({ DOM: vnodes }),
        dispose: () => {
            dispose();
            disposeDrivers();
        },
        cropper$: sinks.cropper$,
        exportResult$: sinks.exportResult$,
        uploadBody$,
        exportError$
    };
};
