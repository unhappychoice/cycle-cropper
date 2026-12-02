import Stream from "xstream";
import { Props, Sources } from "./interfaces";

export interface Actions {
    onImageChanged$: Stream<string>;
    onImageElementLoaded$: Stream<HTMLImageElement | HTMLCanvasElement>;
    onPropsLoaded$: Stream<Props>;
}

export const intent = (sources: Sources, imageSelector: string): Actions => {
    const onImageChanged$ = sources.image$;
    const onImageElementLoaded$ = sources.DOM.select(imageSelector).element() as Stream<
        HTMLImageElement | HTMLCanvasElement
    >;
    const onPropsLoaded$ = sources.props$;

    return { onImageChanged$, onImageElementLoaded$, onPropsLoaded$ };
};
