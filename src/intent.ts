import Stream from "xstream";
import { Props, Sources } from "./interfaces";

export interface Actions {
    onImageChanged$: Stream<string>;
    onImageElementLoaded$: Stream<HTMLImageElement | undefined>;
    onPropsLoaded$: Stream<Props | null | undefined>;
}

export const intent = (sources: Sources, onImageElementLoaded$: Stream<HTMLImageElement | undefined>): Actions => ({
    onImageChanged$: sources.image$,
    onImageElementLoaded$,
    onPropsLoaded$: sources.props$
});
