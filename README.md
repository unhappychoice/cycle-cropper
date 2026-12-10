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
import {div, DOMSource, h1, makeDOMDriver} from "@cycle/dom";
import {run} from "@cycle/run";
import {CropperComponent} from "cycle-cropper";
import type {Props} from "cycle-cropper";
import Stream from "xstream";

const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240">' +
    '<rect width="320" height="240" fill="steelblue"/>' +
    '<circle cx="160" cy="120" r="80" fill="gold"/></svg>';
const image$ = Stream.of(`data:image/svg+xml,${encodeURIComponent(svg)}`);

const main = (sources: { DOM: DOMSource }) => {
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

`checkOrientation` defaults to `false`. Set `checkOrientation: true` in `props$` to enable
Cropper.js EXIF orientation handling. This can send a separate XMLHttpRequest for the image URL
governed by the Content Security Policy `connect-src` directive. The image element request is
governed by `img-src`.

On mount and replacement (via `image$` or `cropper.replace()`), inline JPEGs
with a `data:image/jpeg;base64,` prefix and more than 4,194,304 base64 payload
characters (4 MiB of encoded ASCII)
bypass Cropper.js EXIF processing and load through the browser. Subsequent
images within the limit still receive EXIF processing when enabled.

On mount and image replacement, the EXIF request is aborted after three seconds or when
download progress exceeds 8 MiB (8,388,608 bytes), including responses without
`Content-Length`. Cropper.js then loads the image normally without EXIF correction.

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
    props$: Stream.of({ aspectRatio: 1 }),
    aspectRatio$
});
```

`props$.aspectRatio` sets the starting ratio, and `NaN` allows free-form crops.
The latest selection carries over to replacement images and remounted image
elements. If selections arrive while an image is loading, the component applies
the latest one when it is ready.

### Export a PNG on demand

The npm release `cycle-cropper@1.1.18` lacks both the `export$` source and the
`exportResult$` sink. The pinned commit below provides both streams. Build and
install it to run the example using Node.js 24.15.0 or later in the 24.x series
and Yarn 1.22.22.

From your app directory, clone the repository into a sibling directory, build
the package, and install the resulting tarball:

```sh
git clone https://github.com/unhappychoice/cycle-cropper.git ../cycle-cropper
(
    cd ../cycle-cropper &&
    git checkout --detach 5a9dac53ad9e019d782aca661feb4738079431f2 &&
    yarn install --frozen-lockfile &&
    yarn build &&
    npm pack
)
npm install ../cycle-cropper/cycle-cropper-1.1.18.tgz
```

The tarball uses the checkout's package version, 1.1.18. Its peer dependencies
are `@cycle/dom` (`^22.2.0 || ^23.0.0`), `@cycle/run` (`^5.2.0`), and
`xstream` (`^11.*`).

Map a Save button's clicks to `export$` triggers and consume `exportResult$`
through a sink in your app. The component ignores the trigger value. Render a
button such as `<button type="button" class="save">Save</button>`. Each accepted
request captures the current crop at its default dimensions and encodes it as
a PNG. Results arrive as encoding finishes.

```typescript
const cropperSinks = CropperComponent({
    DOM: sources.DOM,
    image$,
    props$: Stream.of({ aspectRatio: 1 }),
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

`not-ready` means the cropper has no canvas available yet. `encoding-failed`
means the canvas could not be captured or encoded.

Current source builds can also return `no-crop` and `pixel-budget-exceeded`.
`no-crop` means the image is ready but there is no crop with positive width and
height, such as before the first selection with `autoCrop: false` or after
clearing a selection. Select a region and click Save again.
`pixel-budget-exceeded` means the original image, the transformed
source canvas, or the selected crop exceeds 8,388,608 pixels. The check rounds
fractional dimensions up and runs before allocating a canvas. Crops fully
inside an unrotated, unscaled image with an even width and height can be drawn
directly into the output canvas, including crops with rounded corners. When
the direct path is unavailable, Cropper.js can use a source canvas as well as
the output canvas. Together they can hold up to 16,777,216 pixels (64 MiB of
RGBA pixel buffers) per export.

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
