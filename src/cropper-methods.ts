import type Cropper from "cropperjs";

type GeometryGetter = "getCanvasData" | "getCropBoxData" | "getImageData" | "getContainerData";

export type CropperMethod<Method extends keyof Cropper, Instance> = Method extends GeometryGetter
    ? () => Partial<ReturnType<Cropper[Method]>>
    : Cropper[Method] extends (...args: infer Args) => Cropper
      ? (...args: Args) => Instance
      : Cropper[Method];
