# FAQ and troubleshooting

This guide covers builds from the current source. For the published npm
version and source build instructions, see the [README](../README.md).

## Why is the cropper missing or unstyled?

Include the component's `DOM` sink in the view passed to your Cycle.js DOM
driver. The component waits for its image element and the first `props$`
emission. Use `Stream.of<Props | null | undefined>(null)` for default options
and emit an image URL on `image$`.

If the image appears without crop controls or handles, check that your browser
entry point imports `cropperjs/dist/cropper.css` and that your bundler processes
CSS imports. The [source build example](../README.md#stylesheet-setup-for-source-builds)
shows the complete setup.

## Why does the cropper fail to appear when I set `preview`?

Check the `error` callback in `props$`. Any of these configuration errors can
stop the cropper from building, so `ready` never fires for that load.

- A `SyntaxError` in `event.detail` means the preview selector is invalid.
  Check it with `document.querySelectorAll()`.
- `A preview target cannot contain the cropper source element.` means at
  least one target is the source image or one of its ancestors.
- `A preview target cannot overlap another mounted cropper.` means a target
  is, contains, or sits inside a mounted cropper's source image, generated UI,
  or keyboard control. For example, `preview: ".cropper-keyboard-control"`
  selects a sibling's control when that sibling has keyboard support enabled.

Check every match. One invalid target prevents all previews from attaching.
If your DOM driver mounts at `#app`, put a preview container beside it and
set `preview: "#preview"` in your mount options.

```html
<div id="app"></div>
<div id="preview" style="width: 100px; height: 100px; overflow: hidden"></div>
```

Remount the component with the corrected options. Multiple croppers can
[share this external container](api.md#preview-targets). It shows the crop
from the most recently attached cropper.

## Why did changing `props$` have no visible effect?

The first `props$` emission configures the initial mount. Later emissions are
used when the image element remounts. To update the mounted cropper's aspect
ratio, emit a number on `aspectRatio$`. To load another image in the same
component, emit its URL on `image$`.

## Why did saving a PNG fail?

Read the `reason` field on a failed `exportResult$` result and retry after
addressing the reported condition.

| Reason | What to do |
| --- | --- |
| `not-ready` | Wait for any queued image update to run and check that the image is loaded and the cropper has a canvas. See the retry steps below. |
| `no-crop` | Select a region with positive width and height. This can occur with `autoCrop: false` or after clearing the crop. |
| `pixel-budget-exceeded` | Check the original image, transformed source canvas, selected crop, and calculated PNG output separately. Each has a limit of 8,388,608 pixels. See the sizing example below. |
| `busy` | Wait for one of the two active exports on this component to finish before retrying. |
| `encoding-failed` | Retry the export. If it keeps failing, try a local image to check whether the failure is specific to the original image. |

For `pixel-budget-exceeded`, round each dimension up before multiplying.
For example, a 4096 × 2048.1 crop counts as 4096 × 2049 pixels, over the limit.
Reducing the height to 2048 brings that crop within budget. If the original
image exceeds the limit, use a smaller image. If only the transformed canvas
is too large, try reducing the image scale. The output size can also
differ from the selection when Cropper.js rounds the source canvas width up
and fits the crop's aspect ratio to the canvas.

If you get `not-ready` after an image update, retry based on how the image changed.

- **Same URL on `image$`** — Even a duplicate blocks export until the queued
  update runs. If the crop was already loaded, retry in a microtask scheduled
  after the emission. No new `ready` event will fire.
- **New image on `image$`** — Wait for the replacement's `ready` callback.
- **`cropper.replace(url, true)`** — Wait until the new image appears even if
  the previous crop box is still visible.
