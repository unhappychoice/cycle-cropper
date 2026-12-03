import Stream from "xstream";
import { Props, Sources } from "./interfaces";

export interface Actions {
    onImageChanged$: Stream<string>;
    onImageElementLoaded$: Stream<HTMLImageElement | HTMLCanvasElement>;
    onPropsLoaded$: Stream<Props | null | undefined>;
}

export const intent = (sources: Sources, imageSelector: string): Actions => {
    const onImageChanged$ = sources.image$;
    const onImageElementLoaded$ = sources.DOM.select(imageSelector)
        .element()
        .map(element => element as HTMLImageElement | HTMLCanvasElement);
    const onPropsLoaded$ = sources.props$;

    return { onImageChanged$, onImageElementLoaded$, onPropsLoaded$ };
};
