# cycle-cropper
[![Tests](https://github.com/unhappychoice/cycle-cropper/actions/workflows/test.yml/badge.svg?branch=master)](https://github.com/unhappychoice/cycle-cropper/actions/workflows/test.yml)
[![npm version](https://badge.fury.io/js/cycle-cropper.svg)](https://badge.fury.io/js/cycle-cropper)
[![Libraries.io dependency status for GitHub repo](https://img.shields.io/librariesio/github/unhappychoice/cycle-cropper.svg)](https://libraries.io/github/unhappychoice/cycle-cropper)
![npm bundle size](https://img.shields.io/bundlephobia/min/cycle-cropper.svg)
![npm](https://img.shields.io/npm/dt/cycle-cropper.svg)
![GitHub](https://img.shields.io/github/license/unhappychoice/cycle-cropper.svg)

cycle-cropper is a [Cropper.js](https://github.com/fengyuanchen/cropperjs) wrapper for developers adding interactive image cropping to Cycle.js apps.

![Image Cropper example with a square crop selection around a yellow circle](docs/cropper-example.png)

### Features

- Render an interactive image cropper through the Cycle.js DOM driver.
- Replace the displayed image by emitting a new URL on `image$`.
- React to crop and zoom events through xstream sinks.
- Access the Cropper.js instance through `cropper$` to read the cropped canvas.

### Installation

```sh
npm install cycle-cropper@1.1.18 @cycle/dom@19 @cycle/run@3 xstream@11
```

The published version (1.1.18) expects `@cycle/dom` 19.x, `@cycle/run` 3.x, and `xstream` 11.x.

### Quick start

Version 1.1.18 imports the Cropper.js stylesheet automatically. Use a bundler
that handles CSS imports. Serve a photo at `/photo.jpg` and add
`<div id="app"></div>` to your HTML. Use this as your browser entry point:

```javascript
import { button, div, makeDOMDriver } from "@cycle/dom";
import { run } from "@cycle/run";
import { CropperComponent } from "cycle-cropper";
import Stream from "xstream";

const main = ({ DOM }) => {
    const cropper = CropperComponent({
        DOM,
        image$: DOM.select(".load-photo").events("click").map(() => "/photo.jpg"),
        props$: Stream.of({ viewMode: 1, autoCropArea: 0.8 })
    });

    return {
        DOM: cropper.DOM.map(view => div([
            button(".load-photo", { attrs: { type: "button" } }, "Load photo"),
            view
        ]))
    };
};

run(main, { DOM: makeDOMDriver("#app") });
```

Open the app, click **Load photo**, and drag a corner of the crop box to frame
your selection. The click sends the URL through `image$` after the cropper has
mounted.

### Props in 1.1.18

The published `Props` type supports these options:

- Crop box: `autoCrop`, `autoCropArea`, `cropBoxMovable`, `cropBoxResizable`
- Appearance: `background`, `center`, `guides`, `highlight`, `modal`, `preview` (a selector string)
- Image loading and layout: `checkCrossOrigin`, `checkOrientation`, `responsive`, `restore`, `viewMode`
- Minimum dimensions: `minContainerWidth`, `minContainerHeight`, `minCanvasWidth`, `minCanvasHeight`, `minCropBoxWidth`, `minCropBoxHeight`
- Interaction: `movable`, `rotatable`, `scalable`, `toggleDragModeOnDblclick`, `zoomable`, `zoomOnTouch`, `zoomOnWheel`

The 1.1.18 type also declares the misspelling `wheelZoomRation`. This release forwards it unchanged, so it has no effect on Cropper.js wheel zoom.

### Stylesheet setup for source builds

See the [getting started walkthrough](docs/getting-started.md) to build the
package and try your first crop.

The current source's JavaScript entry point loads independently of the stylesheet.
In browser apps, add Cropper.js 1.x as a direct dependency
(`npm install cropperjs@^1.7.0`) and import its stylesheet once in your browser
entry point using a bundler that handles CSS imports.

If `noUncheckedSideEffectImports` is enabled and your tooling does not already
declare CSS imports, add the following to a `cropper-css.d.ts` file included by
your app's `tsconfig.json` (for example, under `src/`).

```ts
declare module "cropperjs/dist/cropper.css";
```

Add a mount point to your page.

```html
<div id="app"></div>
```

```typescript
import "cropperjs/dist/cropper.css";
import {div, MainDOMSource, h1, makeDOMDriver} from "@cycle/dom";
import {run} from "@cycle/run";
import {CropperComponent} from "cycle-cropper";
import type {Props} from "cycle-cropper";
import Stream from "xstream";

const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240">' +
    '<rect width="320" height="240" fill="steelblue"/>' +
    '<circle cx="160" cy="120" r="80" fill="gold"/></svg>';
const image$ = Stream.of(`data:image/svg+xml,${encodeURIComponent(svg)}`);

const main = (sources: { DOM: MainDOMSource }) => {
    const cropperSinks = CropperComponent({
        DOM: sources.DOM,
        image$,
        props$: Stream.of<Props | null | undefined>({ aspectRatio: 1 })
    });

    const dom$ = cropperSinks.DOM.map(cropper => div([h1("Image Cropper"), cropper]));

    return { DOM: dom$ };
};

run(main, {
    DOM: makeDOMDriver("#app")
});
```

Call `cropperSinks.dispose()` when you remove or replace a component instance to
destroy the mounted cropper and release its subscriptions to `image$`, `props$`,
and, when supplied, `aspectRatio$`.

### Unreleased props

See the [API reference](docs/api.md) for the current source build's inputs, outputs,
and option lifecycle.

The current source expands `Props` to cover [Cropper.js 1.x options](https://github.com/fengyuanchen/cropperjs/tree/v1.7.0#options)
such as `aspectRatio`, `initialAspectRatio`, `data`, `dragMode`, and `wheelZoomRatio`. These options require a build from the current source until a newer release includes them.

The current source also converts the deprecated `wheelZoomRation` alias to `wheelZoomRatio` before passing options to Cropper.js. A defined `wheelZoomRatio` takes precedence.

The current `Props` type excludes the `crop`, `cropend`, `cropmove`, `cropstart`, and `zoom` callbacks. The component exposes these events as the `crop$`, `cropEnd$`, `cropMove$`, `cropStart$`, and `zoom$` sinks.

`checkOrientation` defaults to `false`. Initial loads and full replacements via
`image$` or `cropper.replace(url)` use Cropper.js EXIF orientation handling when
`checkOrientation: true` is set in `props$` and at least one of `rotatable` or
`scalable` is enabled.

When the cropper is ready and has an image clone, `cropper.replace(url, true)`
swaps the image sources, preserves the current crop geometry and transforms,
and skips EXIF processing for the new image. When this shortcut is unavailable,
the call performs a full replacement. Use `cropper.replace(url)` when the new
image needs EXIF orientation handling.

With EXIF handling enabled, mounting or fully replacing a remote image first
requires loading the original URL under the Content Security Policy `img-src`
directive. The component then fetches the image for EXIF metadata in a separate
request governed by `connect-src` and CORS. If the metadata request encounters
a redirect, the component skips EXIF correction and displays the original image
without following the redirect. If a direct response requires an orientation
change, Cropper.js renders a corrected `data:` URL, which also requires
`img-src` to allow `data:`.

If a remote JPEG appears without the expected rotation, check the metadata
request in your browser's Network panel. It must return a successful response
with `Content-Type: image/jpeg`. A `.jpg` URL alone is insufficient. For
`blob:` URLs, the component skips the content type check.

The component stops reading the response as soon as the JPEG headers rule out
correction. If correction is needed, it reads the entire image. The request
times out after three seconds and stops if the decoded bytes read exceed
8 MiB (8,388,608 bytes), even without `Content-Length`. If the request fails,
hits either limit, or the browser lacks `AbortController`, the component loads
the original image without EXIF correction.

On initial loads and full replacements, inline JPEGs with a
`data:image/jpeg;base64,` prefix and more than 4,194,304 base64 payload
characters (4 MiB of encoded ASCII) bypass Cropper.js EXIF processing and load
through the browser. Inline JPEGs within the limit still receive EXIF processing
on those loads when orientation checking is enabled.

### Switch crop aspect ratios

In a build from the current source, pass an optional `aspectRatio$` stream to
switch presets on the current image. Render buttons with the classes
`.ratio-square`, `.ratio-wide`, and `.ratio-free`, then map their clicks to ratios.

```typescript
const { DOM } = sources;
const aspectRatio$ = Stream.merge(
    DOM.select(".ratio-square").events("click").map(() => 1),
    DOM.select(".ratio-wide").events("click").map(() => 16 / 9),
    DOM.select(".ratio-free").events("click").map(() => NaN)
);

const cropperSinks = CropperComponent({
    DOM,
    image$,
    props$: Stream.of<Props | null | undefined>({ aspectRatio: 1 }),
    aspectRatio$
});
```

`props$.aspectRatio` sets the starting ratio, and `NaN` allows free-form crops.
The latest selection carries over to replacement images and remounted image
elements. During an initial load or a full replacement, the component applies
only the latest selection when the cropper becomes ready.

When `cropper.replace(url, true)` swaps same-size images in place, the cropper
stays ready. Changing the ratio can trigger `crop$` updates while the previous
image is still visible. See [when aspect ratio changes take effect](docs/api.md#when-aspect-ratio-changes-take-effect)
for changes requested by event listeners or while the cropper is disabled.

### Export a PNG on demand

Use a build from the current source for the `export$` source and
`exportResult$` sink. Follow the [getting started walkthrough](docs/getting-started.md)
to install the source build and mount a cropper.

Map a Save button's clicks to `export$` triggers and consume `exportResult$`
through a sink in your app. The component ignores the trigger value. Render a
button such as `<button type="button" class="save">Save</button>`. Each accepted
request captures the current crop at its default dimensions and encodes it as
a PNG. Results arrive as encoding finishes.

```typescript
const cropperSinks = CropperComponent({
    DOM: sources.DOM,
    image$,
    props$: Stream.of<Props | null | undefined>({ aspectRatio: 1 }),
    export$: sources.DOM.select(".save").events("click").map<unknown>(() => undefined)
});

const uploadBody$ = cropperSinks.exportResult$
    .filter(result => result.ok === true)
    .map(result => {
        const body = new FormData();
        body.append("avatar", result.blob, "avatar.png");
        return body;
    });

const exportError$ = cropperSinks.exportResult$
    .filter(result => result.ok === false)
    .map(result => result.reason);
```

With a build from the current source, add `keyboard: true` to the component
inputs and render Save after the cropper. Tab to **Crop selection**, press Enter
if a selection is needed, and use the arrow keys to move it. Hold Shift with an
arrow key to resize. Tab to **Save** and press Enter to export the selection.

See [PNG export troubleshooting](docs/troubleshooting.md#why-did-saving-a-png-fail)
for the failure reasons and how to retry.

The exporter checks the original image, transformed source canvas, selected
crop, and calculated PNG output separately before allocating an export canvas.
It rounds each dimension up and returns `pixel-budget-exceeded` if any size
is invalid or exceeds 8,388,608 pixels.

Crops entirely outside the image use only the transparent output canvas.
Overlapping crops
can be drawn directly into the output canvas when the rotation
is a multiple of 90°, both natural dimensions are even, and each scale factor is 1 or -1. This
includes horizontal and vertical flips and crops with rounded corners. Areas
outside the image remain transparent.
When the direct path is unavailable, Cropper.js can use a source canvas as
well as the output canvas. Together they can hold up to 16,777,216
pixels (64 MiB of RGBA pixel buffers) per export.

Each component allows two exports in flight. Further requests immediately return
`busy` and can be retried after an active export finishes. The user can retry
other failures with another click. `export$` is optional.

### Troubleshooting

See the [FAQ and troubleshooting guide](docs/troubleshooting.md) for help
with mounting, updating options, and exporting PNGs from a source build.

### Tests

Use Node.js 24.15.0 or later in the 24.x series and Yarn 1.22.22.
Run `yarn install --frozen-lockfile` to install dependencies, then `yarn test`
to build the package, run the test suite offline, and report coverage.
Run `yarn test:peer-compatibility` to also check the packed package against supported
peer dependency versions. This check downloads dependencies from the npm registry.

### License

see [LICENSE](./LICENSE)
