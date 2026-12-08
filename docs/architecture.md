# Architecture

`cycle-cropper` wraps Cropper.js 1.x in a Cycle.js component. It takes image URLs and cropper options as xstream inputs, and exposes a virtual DOM node, crop events, and optional PNG export results as streams.

## Follow the component

1. Start in [`src/component.ts`](../src/component.ts) at `CropperComponent`. It connects the input streams to the model, returns the DOM stream from the view, and exposes the model's cropper and event streams.
2. [`src/view.ts`](../src/view.ts) renders `.cropper-container` with an image with a per-instance ID. The image VNode's `insert` hook passes its `HTMLImageElement` to the component callback, and its `destroy` hook passes `undefined`. [`src/component.ts`](../src/component.ts) forwards both values through `imageElement$`, which starts with `undefined` before the first insertion. [`src/intent.ts`](../src/intent.ts) passes the supplied stream through as `actions.onImageElementLoaded$`, alongside the actions for `image$` and `props$`. The component accepts `sources.DOM` for [API compatibility](api.md#sources).
3. [`src/model.ts`](../src/model.ts) receives the element through `actions.onImageElementLoaded$` and waits for both an image element and a props emission before creating the cropper. The initial mount uses the first props emission, even if newer props arrive before the image element. When the element changes or the stream emits `undefined` on destruction, the model destroys the previous instance. Each subsequent mount uses the latest props. [`src/options.ts`](../src/options.ts) normalizes the options before the model wires Cropper.js callbacks to the event streams. The model sets the latest image URL before constructing each cropper when a URL is available. When the options include saved crop data, the model waits for a nonempty image URL before constructing the cropper so Cropper.js applies the data on load. Later URLs go through `cropper.replace()` with cleanup for canceled image sizing. The model keeps the mounted instance available to later subscribers.
4. In `component.ts`, `aspectRatio$` applies the latest preset when each cropper is ready. Calling `dispose()` destroys the mounted cropper and releases the element, image, props, and aspect ratio subscriptions. An optional `export$` emission samples the current instance, draws the crop directly when possible or uses `getCroppedCanvas()`, and encodes the canvas with `toBlob()`. `exportResult$` emits the resulting PNG blob or an error reason.

The package entry point, [`src/index.ts`](../src/index.ts), exports the component and its public types. See [`src/interfaces.ts`](../src/interfaces.ts) for the source and sink contracts.

## Find the tests

- [`test/component.test.cjs`](../test/component.test.cjs) covers rendering, image changes, event streams, and PNG exports.
- [`test/remount.test.cjs`](../test/remount.test.cjs) covers rebinding the cropper, events, and PNG exports after remounting.
- [`test/replacement.test.cjs`](../test/replacement.test.cjs) covers cleanup when a replacement interrupts Cropper.js image sizing.
- [`test/peer-compatibility.cjs`](../test/peer-compatibility.cjs) checks the packed package from a consumer project with supported peer versions.

See [Contributing](../CONTRIBUTING.md) for setup and check commands.
