import Stream from "xstream";
import { Props, Sources } from "./interfaces";

export interface Actions {
    onImageChanged$: Stream<string>;
    onImageElementLoaded$: Stream<HTMLImageElement | undefined>;
    onPropsLoaded$: Stream<Props | null | undefined>;
}

export const intent = (sources: Sources, imageSelector: string): Actions => {
    const onImageChanged$ = sources.image$;
    const onImageElementLoaded$ = sources.DOM.select(imageSelector)
        .elements()
        .map(elements => elements[0] as HTMLImageElement | undefined);
    const onPropsLoaded$ = sources.props$;

    return { onImageChanged$, onImageElementLoaded$, onPropsLoaded$ };
};
