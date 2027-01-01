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
| `image$` | `Stream<string>` | Emit a URL to [load or replace the image](#image-updates). Empty strings are ignored. |
| `props$` | `Stream<Props \| null \| undefined>` | Mount options. Emit `null` or `undefined` to use defaults. |
| `aspectRatio$` | `Stream<number>` (optional) | Changes the crop ratio on the current image. Use `NaN` for free-form cropping. The latest ratio carries over to replacement images and remounts. |
| `export$` | `Stream<unknown>` (optional) | Requests a PNG of the current crop. The emitted value is ignored. |
| `keyboard` | `boolean` (optional) | Set to `true` to render a focusable, labeled crop control with instructions. |

The first mount waits for the DOM driver to insert the image element and uses
the first `props$` emission, even if more props arrive before the cropper is
created. If the options include `data` to restore a saved crop, the component
also waits for a nonempty URL on `image$` before creating the cropper and
emitting it on `cropper$`.

The component automatically restores the saved rectangle on the initial image
only with `autoCrop: true` (the default). With `autoCrop: false`, the image
starts without a selection.
Creating one later with Enter or `crop()` uses the default crop box. To restore
the rectangle manually, wait for the initial image's `ready` event, then call
`cropper.crop().setData(savedCrop)` to create a selection and apply the saved
coordinates and dimensions. A full replacement with a different URL starts
without the saved crop.

Subsequent mounts use the latest `props$` emission available when the cropper
is created. Use `aspectRatio$` to change the aspect ratio while the image stays
mounted.

With keyboard controls enabled, Enter creates a selection if none exists.
Arrow keys move it by 10 CSS pixels. Shift+Right or Shift+Down increases
the width or height, respectively, and Shift+Left or Shift+Up decreases it.
Cropper.js applies the active aspect ratio and crop box limits. Movement and
resizing respect `cropBoxMovable` and `cropBoxResizable`. Focus **Crop selection**
and make sure the cropper is ready and enabled.

The control ignores key presses while an [image update](#image-updates) is
queued, even if `image$` emits the current URL. For a duplicate URL, try again
after the microtask runs. For a full replacement, wait for `ready`. During an
in-place swap with `cropper.replace(url, true)`, the cropper stays ready but
the control ignores keys until the new image loads. Press the key again once
the new image appears.

### Image updates

After mount, the component applies the last nonempty URL emitted synchronously
on `image$` in a microtask. A later `cropper.replace()` call supersedes a pending
stream update. If you emit a URL while the cropper is disabled, emit it again
after calling `enable()` to update the same mounted instance.

If the URL resolves to the current image URL, the component keeps the selection
and skips the reload, so `ready` does not fire again. The comparison uses the
current image, including one set by `cropper.replace()`. For example, emitting
`photo.png` again after navigating from `/one/` to `/two/` loads a new image
if the URL now resolves to `/two/photo.png` instead of `/one/photo.png`.

After a load error, emit the same URL again to retry, even if you have no
`error` callback in `props$`.

## Sinks

| Output | Type | Behavior |
| --- | --- | --- |
| `DOM` | `Stream<VNode>` | Place this node in your app's DOM sink to render the cropper. |
| `cropper$` | `Stream<CropperInstance>` | Emits the Cropper.js instance when it is created. Image loading can still be in progress. Before the first image URL arrives, `getData()` with default options returns `{ x: 0, y: 0, width: 0, height: 0, rotate: 0, scaleX: 1, scaleY: 1 }`. Once the image loads, it returns the actual crop data. |
| `crop$` | `Stream<CropEvent>` | Crop updates. The `rotate`, `scaleX`, and `scaleY` detail fields depend on whether rotation and scaling are enabled. |
| `cropStart$` | `Stream<CropStartEvent>` | Start of a crop interaction. |
| `cropMove$` | `Stream<CropMoveEvent>` | Movement during a crop interaction. |
| `cropEnd$` | `Stream<CropEndEvent>` | End of a crop interaction, including when the window loses focus during a drag. |
| `zoom$` | `Stream<ZoomEvent>` | Zoom events. Programmatic zoom can emit a detail with `originalEvent` set to `undefined`. |
| `exportResult$` | `Stream<ExportResult>` | Consume this stream to process export requests and receive results as they finish. |

The crop and zoom sinks forward the original DOM events. For these events and
the `ready` and `error` callbacks, `currentTarget` is `null` after dispatch.
Calling `destroy()` sets the target's `cropper` property to `undefined` even
during dispatch. Guard both the target and the instance, as well as optional
geometry fields, with `event.currentTarget?.cropper?.getCropBoxData().width?.toFixed()`.

When window blur ends a drag, `detail.originalEvent` is the original
`FocusEvent`. Use `originalEvent instanceof FocusEvent` to narrow the type
before reading focus-specific fields such as `relatedTarget`.

On initial loads and full replacements via `image$` or `cropper.replace(url)`,
`getCroppedCanvas()` can return `null` while the image loads. Check the return
value before reading canvas properties, or wait for the `ready` callback in
`props$` before requesting the canvas.

During an initial load or a full replacement, the component uses the latest
`aspectRatio$` selection to render the image. With `autoCrop: true`, the first
`crop$` event already reflects that ratio and arrives before the `ready` callback.

When the cropper is ready and has an image clone, `cropper.replace(url, true)`
swaps same-size images in place. Cropper.js stays ready, so a non-null canvas
can still show the previous image while the new one loads. The earlier `ready`
callback applies to the previous image and does not fire again when the swap
finishes. Use `cropper.replace(url)` for a fresh `ready` callback.

During an in-place swap, `aspectRatio$` changes can still trigger `crop$` events
before the new image appears. The last selected ratio remains in effect after
the swap.

If you only need a PNG, request it through `export$`. While the swap is pending,
`exportResult$` reports `{ ok: false, reason: "not-ready" }` so you can retry.

`getImageData()` can return an empty object before Cropper.js determines the
image dimensions. `getContainerData()` and `getCanvasData()` return empty
objects until the image is ready.
`getCropBoxData()` returns an empty object until the image is ready and a crop
is selected. This includes the time before the first selection with
`autoCrop: false` and the time after calling `clear()`. All four getters
have optional fields. Check the fields before using them as numbers, for
example with `cropper.getImageData().naturalWidth?.toFixed()`.

`getData(rounded?)` always returns numeric `x`, `y`, `width`, and `height`.
Before and after image loading, it omits `rotate` when `rotatable: false` and
omits `scaleX` and `scaleY` when `scalable: false`. Passing `true` rounds the
coordinates and dimensions.

### When aspect ratio changes take effect

A ready, enabled cropper normally applies a new `aspectRatio$` value immediately.
Repeating the current ratio preserves the selection. Two cases defer changes:

- If a crop or zoom listener emits a ratio, the component waits until all
  listeners have received the current event. For example, if the first
  `crop$` listener requests a square crop, the next listener can still read
  the original rectangle with `getData()` during that event.
- If you call `disable()` on a ready cropper, it keeps only the latest ratio
  emitted while disabled and applies it when you call `enable()`.

### Applying transforms when an image loads

The first `cropper$` emission can arrive before the image is ready. Until
then, `move()`, `zoom()`, `zoomTo()`, `rotate()`, `scaleX()`, `scaleY()`, and
`setCanvasData()` return the same instance without applying or queuing the
change.

To rotate the initial image and each full replacement by 90 degrees, use
the `ready` callback in `props$`:

```typescript
const props$ = Stream.of<Props | null | undefined>({
    ready(event) {
        event.currentTarget?.cropper?.rotate(90);
    }
});
```

### Cropper instance lifecycle

New subscribers to `cropper$` immediately receive the current instance if one
is mounted. Replacing the image through `image$` reuses that instance, so
`cropper$` does not emit again for each URL. Use the `ready` callback in
`props$` to act on each fully loaded replacement.

Unmounting the image element or calling `cropper.destroy()` clears the current
instance without emitting `undefined` on `cropper$`. Subscribers wait for the
next mount. After `destroy()`, emitting another URL alone cannot recreate the
cropper. Remount the image element to create a new instance with the latest
nonempty URL from `image$`.

### PNG export results

Subscribe to `exportResult$` before triggering `export$`. Without an `export$`
source, the result stream completes immediately. Results arrive in completion
order as `{ ok: true, blob }` for a PNG or `{ ok: false, reason }` for a failure.

| Reason | When it occurs |
| --- | --- |
| `busy` | The component already has two exports in progress. It rejects the request immediately. |
| `not-ready` | The cropper or its canvas is unavailable, an image update is queued, or a replacement image is still loading. |
| `no-crop` | The crop box is missing or its width or height is not positive. |
| `pixel-budget-exceeded` | The original image, transformed source canvas, or crop has invalid dimensions or exceeds 8,388,608 pixels after rounding each dimension up. |
| `encoding-failed` | Capturing or encoding the crop throws an exception, or `toBlob()` returns no blob through its callback. |

The component checks for duplicate URLs in the [image update](#image-updates)
microtask. Even if you emit the current URL on `image$`, triggering `export$`
synchronously returns `not-ready`. For an already loaded crop, retry after
that microtask runs. A duplicate does not fire `ready` again. If the update
starts loading a replacement, wait for its `ready` callback before retrying.

If the result stream stops and you subscribe again, pending exports still count
toward the two-export limit until they finish. The new subscription receives
only results from new requests.

See [Export a PNG on demand](../README.md#export-a-png-on-demand) for an example
and [PNG export troubleshooting](troubleshooting.md#why-did-saving-a-png-fail)
for how to retry each failure.

### Disposal

Call `dispose()` when removing or replacing a component instance to release its
subscriptions to `image$`, `props$`, and any supplied `aspectRatio$` or `export$`.
Disposal stops new export requests. Pending PNG results can still reach an active
`exportResult$` subscriber.

## Options

`Props` accepts [Cropper.js 1.7.1 options](https://github.com/fengyuanchen/cropperjs/tree/v1.7.1#options)
except for `crop`, `cropend`, `cropmove`, `cropstart`, and `zoom`. Subscribe to
the corresponding sinks to handle those events.

- `checkOrientation` defaults to `false`. Set it to `true` to [check JPEG orientation](#jpeg-orientation).
- `wheelZoomRation` is a deprecated alias for `wheelZoomRatio`. The alias applies when `wheelZoomRatio` is omitted or `undefined`.

### Rounded crops

Set `borderRadius` in `props$` at mount time to round both the crop box and
the [exported PNG](#png-export-results). For a circular avatar, use a square
selection with a 50% radius:

```typescript
const props$ = Stream.of<Props | null | undefined>({
    aspectRatio: 1,
    borderRadius: "50%"
});
```

The PNG stays square, with transparent pixels outside the circle. On a
non-square selection, `"50%"` produces an ellipse. For rounded corners, use
a pixel radius such as `12` or `"12px"`. The radius scales with the crop box
when exported. The default is `0` (square corners).

### JPEG orientation

With `checkOrientation: true`, the component checks EXIF orientation on the
initial load and full image replacements if either `rotatable` or `scalable`
is enabled. An in-place swap with `cropper.replace(url, true)` skips the check.

The component applies only the enabled transforms. Keep both options enabled
to handle all EXIF orientations. For example, orientation 5 requires a 90°
rotation and a vertical flip. With `rotatable: false`, only the flip applies.
With `scalable: false`, only the rotation applies.

### Preview targets

Set `preview` in `props$` to a CSS selector, an `HTMLElement`, an `HTMLElement[]`,
or a `NodeListOf<HTMLElement>`. For example, `preview: ".preview"` uses every
element with the `preview` class in the source image's document. No target may
be the source image or one of its ancestors.

A target also cannot be a mounted cropper root, an ancestor of that root, or
one of its descendants. Roots include the source image, the generated
`.cropper-container`, and the optional `.cropper-keyboard-control`. If a target
overlaps another mounted cropper, initialization stops and the `error` callback
receives `A preview target cannot overlap another mounted cropper.` in
`event.detail.message`.
See [preview troubleshooting](troubleshooting.md#why-does-the-cropper-fail-to-appear-when-i-set-preview)
for an example layout.

Use distinct targets such as `preview: "#avatar-preview"` and
`preview: "#cover-preview"` to show two crops at once. If several croppers
share an external target, it shows the cropper that attached most recently. Disposing
that component reveals the previous cropper's current image. When the last
cropper detaches, the target regains its original child nodes and inline style.
