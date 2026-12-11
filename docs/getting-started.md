# Getting started

This walkthrough adds an image cropper to an existing Cycle.js browser app with
a bundler that handles TypeScript and CSS imports. It builds from the current
source so you can set an initial square crop. For the published npm release, see
the [README installation instructions](../README.md#installation).

## Build and install the package

Use Node.js 24.15.0 or later in the 24.x series and Yarn 1.22.22. From your app
directory, clone the repository into a sibling directory and pack the build.

```sh
git clone https://github.com/unhappychoice/cycle-cropper.git ../cycle-cropper
(
    cd ../cycle-cropper &&
    yarn install --frozen-lockfile &&
    yarn build &&
    npm pack
)
npm install ../cycle-cropper/cycle-cropper-1.1.18.tgz 'cropperjs@^1.7.0'
```

The source build uses `@cycle/dom` `^22.2.0 || ^23.0.0`, `@cycle/run` `^5.2.0`,
and `xstream` `^11.*` as peers. The tarball shares its version number with the
published npm package, so install it by path to use the build you just made.

## Make your first crop

1. Add the `#app` mount point to your HTML and use the browser entry point from
   the [source build example](../README.md#stylesheet-setup-for-source-builds).
   The CSS import gives the cropper its controls, and the embedded SVG gives you
   an image to try without fetching an external file. If your app already calls
   `run`, render the component's `DOM` sink in your existing view instead.
2. Open the app. The initial crop is square because `props$` emits
   `{ aspectRatio: 1 }`. Drag a corner handle to resize the selection, or drag
   inside the selection to move it over the image.
3. Replace the sample `image$` with `Stream.of("/photo.jpg")`, using a photo
   served by your app at that path. To let users select another image in the
   same cropper, use a stream that emits the new URL each time they choose one.

To turn the selection into a file, follow [Export a PNG on demand](../README.md#export-a-png-on-demand)
for the Save button and result streams. In a current source build, add
`keyboard: true` to the `CropperComponent` inputs in that example. Render the
Save button after the cropper so users can Tab from **Crop selection** to
**Save**.

With the crop control focused, press Enter to create a selection if the app
uses `autoCrop: false` or the selection has been cleared. Use the arrow keys
to move the selection. Hold Shift and press Right or Down to enlarge it, or
Left or Up to shrink it. Tab to **Save** and press Enter to export the adjusted
selection as a PNG.

See the [API reference](api.md) for the available streams and
[troubleshooting](troubleshooting.md) if the controls do not appear.
