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

`not-ready` means the cropper has no canvas available yet. `encoding-failed`
means the canvas could not be captured or encoded. Each component allows two
exports in flight. Further requests immediately return `busy` and can be retried
after an active export finishes. The user can also retry `not-ready` and
`encoding-failed` with another click. `export$` is optional.

### Props

`props$` takes every [cropper.js 1.x option](https://github.com/fengyuanchen/cropperjs/tree/v1.7.0#options)
(`aspectRatio`, `initialAspectRatio`, `data`, `dragMode`, `viewMode`, `preview`, `wheelZoomRatio`, ...),
typed as `Cropper.Options`. The `crop`, `cropend`, `cropmove`, `cropstart` and `zoom` callbacks are left out
because the component exposes them as the `crop$`, `cropEnd$`, `cropMove$`, `cropStart$` and `zoom$` sinks.

`checkOrientation` defaults to `false`. Set `checkOrientation: true` in `props$` to enable
Cropper.js EXIF orientation handling. This can send a separate XMLHttpRequest for the image URL
governed by the Content Security Policy `connect-src` directive. The image element request is
governed by `img-src`.

`wheelZoomRation` (a misspelling of `wheelZoomRatio`) still works but is deprecated.

### Tests

Use Node.js 24.15.0 or later in the 24.x series and Yarn 1.22.22.
Run `yarn install --frozen-lockfile` to install dependencies, then `yarn test`
to build the package, run the test suite offline, and report coverage.
Run `yarn test:peer-compatibility` to also check the packed package against supported
peer dependency versions. This check downloads dependencies from the npm registry.

### License

see [LICENSE](./LICENSE)
