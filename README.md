# cycle-cropper
[![npm version](https://badge.fury.io/js/cycle-cropper.svg)](https://badge.fury.io/js/cycle-cropper)
[![Libraries.io dependency status for GitHub repo](https://img.shields.io/librariesio/github/unhappychoice/cycle-cropper.svg)](https://libraries.io/github/unhappychoice/cycle-cropper)
![npm bundle size](https://img.shields.io/bundlephobia/min/cycle-cropper.svg)
![npm](https://img.shields.io/npm/dt/cycle-cropper.svg)
![GitHub](https://img.shields.io/github/license/unhappychoice/cycle-cropper.svg)

cycle-cropper is component for [cropper.js](https://github.com/fengyuanchen/cropperjs)

### Installation

```sh
npm install cycle-cropper@1.1.18
```

The published version (1.1.18) expects `@cycle/dom` 19.x, `@cycle/run` 3.x, and `xstream` 11.x.

### Usage

```typescript
import { DOMSource } from "@cycle/dom";
import { CropperComponent, Props } from "cycle-cropper";
import Stream from "xstream";

const props: Props = { viewMode: 1, autoCropArea: 0.8 };

export const createCropper = (DOM: DOMSource, image$: Stream<string>) =>
    CropperComponent({ DOM, image$, props$: Stream.of<Props | null | undefined>(props) });
```

Pass a stream of image URLs as `image$` and use the component's `DOM` sink to render the cropper.

### Props in 1.1.18

The published `Props` type supports these options:

- Crop box: `autoCrop`, `autoCropArea`, `cropBoxMovable`, `cropBoxResizable`
- Appearance: `background`, `center`, `guides`, `highlight`, `modal`, `preview` (a selector string)
- Image loading and layout: `checkCrossOrigin`, `checkOrientation`, `responsive`, `restore`, `viewMode`
- Minimum dimensions: `minContainerWidth`, `minContainerHeight`, `minCanvasWidth`, `minCanvasHeight`, `minCropBoxWidth`, `minCropBoxHeight`
- Interaction: `movable`, `rotatable`, `scalable`, `toggleDragModeOnDblclick`, `zoomable`, `zoomOnTouch`, `zoomOnWheel`

The 1.1.18 type also declares the misspelling `wheelZoomRation`. This release forwards it unchanged, so it has no effect on Cropper.js wheel zoom.

### Unreleased props

The current source expands `Props` to cover [Cropper.js 1.x options](https://github.com/fengyuanchen/cropperjs/tree/v1.7.0#options)
such as `aspectRatio`, `initialAspectRatio`, `data`, `dragMode`, and `wheelZoomRatio`. These options require a build from the current source until a newer release includes them.

The current source also converts the deprecated `wheelZoomRation` alias to `wheelZoomRatio` before passing options to Cropper.js. When both spellings are supplied, `wheelZoomRatio` takes precedence.

The component exposes the `crop`, `cropend`, `cropmove`, `cropstart`, and `zoom` events as the `crop$`, `cropEnd$`, `cropMove$`, `cropStart$`, and `zoom$` sinks.

### Tests

Use Node.js 24 and Yarn 1.22.22. Run `yarn install --frozen-lockfile` to install dependencies,
then `yarn test` to build the package, run the full suite, and report coverage.

### License

see [LICENSE](./LICENSE)
