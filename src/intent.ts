import Stream from "xstream";
import { Props, Sources } from "./interfaces";

export interface Actions {
    onImageChanged$: Stream<string>;
    onAspectRatioChanged$: Stream<number> | undefined;
    onImageElementLoaded$: Stream<HTMLImageElement | undefined>;
    onPropsLoaded$: Stream<Props | null | undefined>;
}

export const intent = (sources: Sources, onImageElementLoaded$: Stream<HTMLImageElement | undefined>): Actions => ({
    onImageChanged$: sources.image$,
    onAspectRatioChanged$: sources.aspectRatio$,
    onImageElementLoaded$,
    onPropsLoaded$: sources.props$
});
