import { div, img, VNode } from "@cycle/dom";
import Stream from "xstream";

export const view = (imageSelector: string): Stream<VNode> =>
    Stream.of(div(".cropper-container", [img(imageSelector)]));
