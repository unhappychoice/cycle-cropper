# API reference

This reference describes builds from the current source. For the published npm
release, see the [README](../README.md).

`CropperComponent(sources: Sources): Sinks & { dispose(): void }` is exported
from `cycle-cropper` along with `Sources`, `Sinks`, `Props`, and `ExportResult`.
See the [public types](../src/interfaces.ts) for the TypeScript declarations.

## Sources

| Input | Type | Behavior |
| --- | --- | --- |
| `DOM` | `DOMSource` | Cycle.js DOM source accepted for API compatibility. |
| `image$` | `Stream<string>` | Emit a nonempty URL to replace the image. An empty string leaves the image unchanged. If you emit a URL while the cropper is disabled, emit it again after calling `enable()` to update the same mounted instance. |
| `props$` | `Stream<Props \| null \| undefined>` | Mount options. Emit `null` or `undefined` to use defaults. |
| `aspectRatio$` | `Stream<number>` (optional) | Changes the crop ratio on the current image. Use `NaN` for free-form cropping. The latest ratio carries over to replacement images and remounts. |
| `export$` | `Stream<unknown>` (optional) | Requests a PNG of the current crop. The emitted value is ignored. |

The first mount waits for the DOM driver to insert the image element and for the
first `props$` emission.
Later props emissions are saved for the next mount. Use `aspectRatio$` to change
the aspect ratio while the image stays mounted.

## Sinks

| Output | Type | Behavior |
| --- | --- | --- |
| `DOM` | `Stream<VNode>` | Place this node in your app's DOM sink to render the cropper. |
| `cropper$` | `Stream<CropperInstance>` | Emits the Cropper.js instance when it is created. Image loading can still be in progress. |
| `crop$` | `Stream<CropEvent>` | Crop updates. The `rotate`, `scaleX`, and `scaleY` detail fields depend on whether rotation and scaling are enabled. |
| `cropStart$` | `Stream<Cropper.CropStartEvent>` | Start of a crop interaction. |
| `cropMove$` | `Stream<Cropper.CropMoveEvent>` | Movement during a crop interaction. |
| `cropEnd$` | `Stream<CropEndEvent>` | End of a crop interaction, including when the window loses focus during a drag. |
| `zoom$` | `Stream<ZoomEvent>` | Zoom events. Programmatic zoom can emit a detail with `originalEvent` set to `undefined`. |
| `exportResult$` | `Stream<ExportResult>` | Consume this stream to process export requests and receive results as they finish. |

When window blur ends a drag, `detail.originalEvent` is the original
`FocusEvent`. Use `originalEvent instanceof FocusEvent` to narrow the type
before reading focus-specific fields such as `relatedTarget`.

`getCroppedCanvas()` can return `null` while the image is loading. Check its
return value before reading canvas properties, or wait for the current image's
`ready` callback in `props$` before requesting the canvas.

`getImageData()` can return an empty object before Cropper.js determines the
image dimensions. `getContainerData()` and `getCanvasData()` return empty
objects until the image is ready.
`getCropBoxData()` returns an empty object until the image is ready and a crop
is selected. This includes the time before the first selection with
`autoCrop: false` and the time after calling `clear()`. All four getters
have optional fields. Check the fields before using them as numbers, for
example with `cropper.getImageData().naturalWidth?.toFixed()`.

`setCanvasData()` ignores calls made before the image is ready and returns the
same cropper instance. Call it once the image is ready to update the canvas
position or size.

An export result is `{ ok: true, blob }` for a PNG or `{ ok: false, reason }`
for a failure. See [Export a PNG on demand](../README.md#export-a-png-on-demand)
for the failure reasons, limits, and a usage example.

Call `dispose()` when removing or replacing a component instance to release its
subscriptions to `image$`, `props$`, and any supplied `aspectRatio$` or `export$`.
Disposal stops new export requests. Pending PNG results can still reach an active
`exportResult$` subscriber.

## Options

`Props` accepts [Cropper.js 1.x options](https://github.com/fengyuanchen/cropperjs/tree/v1.7.0#options)
except for `crop`, `cropend`, `cropmove`, `cropstart`, and `zoom`. Subscribe to
the corresponding sinks to handle those events.

- `checkOrientation` defaults to `false`. Set it to `true` to enable EXIF orientation handling.
- `wheelZoomRation` is a deprecated alias for `wheelZoomRatio`. The alias applies when `wheelZoomRatio` is omitted or `undefined`.
