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
| `not-ready` | Wait for the current image to load and the cropper to have a canvas, then retry. After `cropper.replace(url, true)`, wait until the new image appears even if the previous crop box is still visible. |
| `no-crop` | Select a region with positive width and height. This can occur with `autoCrop: false` or after clearing the crop. |
| `pixel-budget-exceeded` | Use a smaller source image or reduce the transform or selection dimensions. The original image, transformed source canvas, and selected crop each have a limit of 8,388,608 pixels. |
| `busy` | Wait for one of the two active exports on this component to finish before retrying. |
| `encoding-failed` | Retry the export. If it keeps failing, try a local image to check whether the failure is specific to the original image. |
