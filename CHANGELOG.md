# Changelog

Dates are npm publication dates in UTC.

## 1.1.18 (2018-01-05)

- Replaced the webpack and declaration bundling steps with a TypeScript build that emits JavaScript and declarations into `dist/`.

## 1.1.17 (2018-01-05)

- Changed the package's TypeScript declaration entry to `dist/index.d.ts`.

## 1.1.16 (2018-01-05)

- Added a declaration bundling step after the webpack build.

## 1.1.15 (2018-01-05)

- Added an npm ignore list for development files and directories.

## 1.1.14 (2018-01-05)

- Changed the package's TypeScript entry from source to `dist/src/index.d.ts`.

## 1.1.13 (2018-01-05)

- Switched the build from FuseBox to webpack, with CSS extraction to `css/cropper.css`.

## 1.1.12 (2017-12-26)

- Changed the FuseBox bundle instructions to disable the loader.

## 1.1.11 (2017-12-26)

- Restored `dist/index.js` as the package's JavaScript entry point.

## 1.1.10 (2017-12-26)

- Expanded the README with usage documentation.

## 1.1.9 (2017-12-02)

- Updated the peer dependency ranges to Cycle DOM 19.x, Cycle Run 3.x, and xstream 11.x.

## 1.1.8 (2017-12-02)

- Declared Cycle DOM, Cycle Run, and xstream as peer dependencies and added TypeScript entry metadata.

## 1.1.7 (2017-12-02)

- Restored the original FuseBox entry configuration.

## 1.1.6 (2017-12-02)

- Updated the FuseBox bundle instructions to include dependency files.

## 1.1.5 (2017-12-02)

- Removed the explicit main file from the FuseBox configuration.

## 1.1.4 (2017-12-02)

- Disabled TypeScript source maps.

## 1.1.3 (2017-12-02)

- Disabled FuseBox source maps.

## 1.1.2 (2017-11-27)

- Version-only update in the repository.

## 1.1.1 (2017-11-27)

- Added `cropper$` to the declared `Sinks` interface.

## 1.1.0 (2017-11-27)

- Exposed the Cropper.js instance through the `cropper$` sink.

## 1.0.4 (2017-11-27)

- Limited cropper creation to the first image element emission.

## 1.0.3 (2017-11-27)

- Version-only update in the repository.

## 1.0.2 (2017-11-27)

- Fixed the Cropper.js callback names used to emit crop start, move, and end events.

## 1.0.1 (2017-11-27)

- Fixed premature completion of crop and zoom event streams.

## 1.0.0 (2017-11-24)

- Published the initial Cycle.js component wrapping Cropper.js.
