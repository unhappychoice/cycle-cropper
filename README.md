# cycle-cropper
[![Tests](https://github.com/unhappychoice/cycle-cropper/actions/workflows/test.yml/badge.svg?branch=master)](https://github.com/unhappychoice/cycle-cropper/actions/workflows/test.yml)
[![npm version](https://badge.fury.io/js/cycle-cropper.svg)](https://badge.fury.io/js/cycle-cropper)
[![Libraries.io dependency status for GitHub repo](https://img.shields.io/librariesio/github/unhappychoice/cycle-cropper.svg)](https://libraries.io/github/unhappychoice/cycle-cropper)
![npm bundle size](https://img.shields.io/bundlephobia/min/cycle-cropper.svg)
![npm](https://img.shields.io/npm/dt/cycle-cropper.svg)
![GitHub](https://img.shields.io/github/license/unhappychoice/cycle-cropper.svg)

cycle-cropper is component for [cropper.js](https://github.com/fengyuanchen/cropperjs)

### Features

- Render an interactive image cropper through the Cycle.js DOM driver.
- Replace the displayed image by emitting a new URL on `image$`.
- React to crop and zoom events through xstream sinks.
- Access the Cropper.js instance through `cropper$` to read the cropped canvas.

### Installation

```sh
npm install cycle-cropper
```

The published version (1.1.18) expects `@cycle/dom` 19.x, `@cycle/run` 3.x, and `xstream` 11.x.

### Usage

The JavaScript entry point loads independently of the stylesheet. In browser apps, add
Cropper.js 1.x as a direct dependency (`npm install cropperjs@^1.7.0`) and import its
stylesheet once in your browser entry point using a bundler that handles CSS imports.
If your app previously relied on cycle-cropper to load the stylesheet automatically,
add the explicit CSS import shown below.

```typescript
import "cropperjs/dist/cropper.css";
import {CropperComponent} from "cycle-cropper";

const main = (sources: Sources): Sinks => {
    const imageInput$ = sources.DOM.select(".image");

    const cropperSinks = CropperComponent({
        DOM: sources.DOM,
        image$: imageInput$,
        props$: Stream.of({ aspectRatio: 1 }) // cropper options
    });

    const imageData$ = cropperSinks.crop$
        .compose(sampleCombine(cropperSinks.cropper$))
        .map(([_, cropper]) => cropper.getCroppedCanvas().toDataURL())

    const dom$ = Stream.of([p("Image Cropper")].concat(cropperSinks.DOM));

    return { DOM: dom$ };
};

run(main, {
    DOM: makeDOMDriver("#app")
});

```

### Export a PNG on demand

Pass a Save button's click stream as `export$` and consume `exportResult$`
through a sink in your app. Render a button such as
`<button type="button" class="save">Save</button>`. Each click captures the current crop at its default
dimensions and encodes it as a PNG. Results arrive as encoding finishes.

```typescript
const cropperSinks = CropperComponent({
    DOM: sources.DOM,
    image$,
    props$: Stream.of({ aspectRatio: 1 }),
    export$: sources.DOM.select(".save").events("click")
});

const uploadBody$ = cropperSinks.exportResult$
    .filter(result => result.ok)
    .map(result => {
        const body = new FormData();
        body.append("avatar", result.blob, "avatar.png");
        return body;
    });

const exportError$ = cropperSinks.exportResult$
    .filter(result => result.ok === false)
    .map(result => result.reason);
```

`not-ready` means the cropper has no canvas available yet. `encoding-failed`
means the canvas could not be captured or encoded. `pixel-budget-exceeded` means
the original image, the transformed source canvas, or the selected crop exceeds
8,388,608 pixels. The check rounds fractional dimensions up and runs before
either export canvas is allocated. Each export can use up to two canvases,
for a combined maximum of 16,777,216 pixels (64 MiB of RGBA pixel buffers).
A failed export can be retried with another click. `export$` is optional.

### Props

`props$` takes every [cropper.js 1.x option](https://github.com/fengyuanchen/cropperjs/tree/v1.7.0#options)
(`aspectRatio`, `initialAspectRatio`, `data`, `dragMode`, `viewMode`, `preview`, `wheelZoomRatio`, ...),
typed as `Cropper.Options`. The `crop`, `cropend`, `cropmove`, `cropstart` and `zoom` callbacks are left out
because the component exposes them as the `crop$`, `cropEnd$`, `cropMove$`, `cropStart$` and `zoom$` sinks.

`wheelZoomRation` (a misspelling of `wheelZoomRatio`) still works but is deprecated.

### Tests

Use Node.js 24.15.0 or later in the 24.x series and Yarn 1.22.22.
Run `yarn install --frozen-lockfile` to install dependencies, then `yarn test`
to build the package, run the test suite offline, and report coverage.
Run `yarn test:peer-compatibility` to also check the packed package against supported
peer dependency versions. This check downloads dependencies from the npm registry.

### License

see [LICENSE](./LICENSE)
