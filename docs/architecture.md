# Architecture

`cycle-cropper` wraps Cropper.js 1.x in a Cycle.js component. It takes image URLs and cropper options as xstream inputs, and exposes a virtual DOM node, crop events, and optional PNG export results as streams.

## Follow the component

1. Start in [`src/component.ts`](../src/component.ts) at `CropperComponent`. It connects the input streams to the model, returns the DOM stream from the view, and builds `cropper$` and the event sinks from the model's `state$`.
2. [`src/view.ts`](../src/view.ts) renders an image with a per-instance ID inside `.cropper-container`. By default this container is the root node. Enabling [keyboard controls](#trace-a-keyboard-action) adds a wrapper. The image VNode's `insert` hook passes its `HTMLImageElement` to the component callback, and its `destroy` hook passes `undefined`. [`src/component.ts`](../src/component.ts) forwards both values through `imageElement$`, which starts with `undefined` before the first insertion. [`src/intent.ts`](../src/intent.ts) passes the supplied stream through as `actions.onImageElementLoaded$`, alongside the actions for `image$` and `props$`. The component accepts `sources.DOM` for [API compatibility](api.md#sources).
3. [`src/model.ts`](../src/model.ts) receives the element through `actions.onImageElementLoaded$` and waits for both an image element and a props emission before creating the cropper. The initial mount uses the first props emission, even if newer props arrive before the image element. When the element changes or the stream emits `undefined` on destruction, the model destroys the previous instance. Each subsequent mount uses the latest props. [`src/options.ts`](../src/options.ts) normalizes the options before the model wires Cropper.js callbacks to the event streams. The model sets the latest image URL before constructing each cropper when a URL is available. When the options include saved crop data, the model waits for a nonempty image URL before constructing the cropper so Cropper.js applies the data on load. The model remembers the latest state for [later subscribers](#trace-a-cropper-remount).
4. Calling `dispose()` in `component.ts` tells the model to destroy the mounted cropper and release the element, image, props, and aspect ratio subscriptions.

The package entry point, [`src/index.ts`](../src/index.ts), exports the component and its public types. See [`src/interfaces.ts`](../src/interfaces.ts) for the source and sink contracts.

## Trace a keyboard action

1. With `keyboard: true`, [`src/component.ts`](../src/component.ts) calls
   `keyboardHooks()` and passes the resulting hooks to the view. [`src/view.ts`](../src/view.ts) renders
   `.cropper-with-keyboard` with a focusable `.cropper-keyboard-control`
   followed by the image container.
2. The control's `insert` hook subscribes to the current state to update the
   instructions and attaches a `keydown` listener. It forwards a key only when
   the control itself has focus and is the event target. Removing the control
   or calling `dispose()` releases both the subscription and the listener.
3. [`src/model.ts`](../src/model.ts) routes the key to the mounted cropper
   only when it is ready, enabled, and has no pending image update.
   [`src/keyboard.ts`](../src/keyboard.ts) calls `crop()` for Enter when no
   selection exists. For an existing selection, it uses `setCropBoxData()`
   to move the box with the arrow keys or resize it with Shift+arrow keys.

## Trace a cropper remount

When the image element unmounts or a caller invokes `cropper.destroy()`,
[`src/model.ts`](../src/model.ts) emits a state with no cropper. In
[`src/component.ts`](../src/component.ts), `currentEvent` switches each event
sink to the new state's stream, so events from the old instance stop reaching
subscribers.

For `cropper$`, [`createMountedStream`](../src/mounted-stream.ts) uses an
internal `undefined` to clear the remembered instance without forwarding it
to subscribers. This also clears values derived with `.map(...).remember()`.
If a listener destroys the cropper during mount notification, `notifyMount`
stops delivering that instance to the remaining listeners. Subscribers waiting
for a cropper receive the next live instance when the image remounts.

## Trace an aspect ratio change

1. [`src/intent.ts`](../src/intent.ts) passes `aspectRatio$` to the model as
   `onAspectRatioChanged$`. [`src/model.ts`](../src/model.ts) keeps the latest
   selection in `latestRatio` across remounts. Each mounted state tracks its
   own `pendingRatio`.
2. On initial loads and full replacements, `finishBuild` in
   [`src/dom-cropper.ts`](../src/dom-cropper.ts) reads the mount's latest
   selection through `getSelectedRatio()` before rendering. The first crop
   reflects that selection even after an imperative `setAspectRatio()` call.
   Without a stream selection, the cropper keeps its current ratio.
3. For a ready, enabled cropper, `applyPendingRatio` in `model.ts` skips
   unchanged ratios and calls `setAspectRatio` for changes. If a crop or zoom
   listener selects a ratio, the model waits until event delivery finishes so
   all listeners see the same geometry. Calling `enable()` applies any selection
   queued while the cropper was disabled.

## Trace an image replacement

After mount, [`src/model.ts`](../src/model.ts) filters out empty URLs and passes
each nonempty `image$` value to the mounted state's `replaceImage`. In
[`src/cropper.ts`](../src/cropper.ts), `replaceImage` ignores updates while the
cropper is disabled. Otherwise it schedules a microtask so the current callback
can finish. If several URLs arrive synchronously, only the last nonempty URL
reaches `applyImage`. It skips the URL already in use. A load error clears
the stored URL so the same image can be retried.

A direct `cropper.replace(url)` call supersedes a queued stream update. Calls
made while dispatching crop or zoom events or handling a load error use the
same queue. Destroying the instance discards pending work.

- A full replacement goes through `reloadImage`, which resets the drag state
  and cancels outstanding image sizing before calling Cropper.js.
- `cropper.replace(url, true)` reuses the image clone when the cropper is ready
  and the clone exists. Otherwise it follows the full replacement path.
  During an in-place swap, the clone can still show the previous image.

## Trace a PNG export

1. [`src/component.ts`](../src/component.ts) creates one exporter per component.
   While `exportResult$` has a subscriber, each `export$` trigger samples the
   current state and passes its cropper to the exporter.
2. [`src/exporter.ts`](../src/exporter.ts) rejects a third concurrent request
   with `busy`. For accepted requests, `encodeCrop` calls `isReplacementReady`
   from [`src/cropper.ts`](../src/cropper.ts) to avoid exporting the previous
   image. It checks the selection and pixel budget before allocating a canvas.
3. [`src/draw-crop.ts`](../src/draw-crop.ts) checks whether it can draw the
   selection directly onto the output canvas. For rounded corners it applies
   [`src/rounded-mask.ts`](../src/rounded-mask.ts) after drawing. If `drawCrop`
   returns `undefined`, the exporter falls back to `cropper.getCroppedCanvas()`.
4. The exporter calls `toBlob()` to encode the PNG. Its `finish` callback
   releases the slot on success or failure. The component uses
   `flattenConcurrently` to deliver [export results](api.md#png-export-results)
   in completion order.

## Find the tests

- [`test/component.test.cjs`](../test/component.test.cjs) covers rendering, image changes, event streams, and PNG exports.
- [`test/keyboard.test.cjs`](../test/keyboard.test.cjs) covers focus, crop box limits, remounts, and disposal of keyboard controls.
- [`test/exporter.test.cjs`](../test/exporter.test.cjs) checks concurrency limits and pixel budgets.
- [`test/export.test.cjs`](../test/export.test.cjs) checks PNG pixels, canvas allocations, and the fallback to Cropper.js.
- [`test/remount.test.cjs`](../test/remount.test.cjs) covers rebinding the cropper, events, and PNG exports after remounting.
- [`test/replacement.test.cjs`](../test/replacement.test.cjs) covers URL batching, replacement order, retries after load errors, sizing cleanup, and PNG exports during same-size swaps.
- [`test/peer-compatibility.cjs`](../test/peer-compatibility.cjs) checks the packed package from a consumer project with supported peer versions.

See [Contributing](../CONTRIBUTING.md) for setup and check commands.
