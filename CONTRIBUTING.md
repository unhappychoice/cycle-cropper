# Contributing

## Set up your checkout

Fork the repository on GitHub and clone your fork. To match the test workflow,
use Node.js 24.15.0 or later in the 24.x series and Yarn 1.22.22.

```sh
yarn install --frozen-lockfile
```

## Run the checks

```sh
yarn lint
yarn test
```

`yarn lint` runs Oxlint on `src/`. `yarn test` builds the TypeScript package
and runs the Node.js test suite with coverage thresholds. Component tests
live in [test/component.test.cjs](test/component.test.cjs).
Run `yarn test:peer-compatibility` for the packed-package compatibility check,
which downloads peer dependencies from the npm registry.

## Open a pull request

Create a branch in your fork, make the change, and run the checks above.
Open a pull request against `master` in `unhappychoice/cycle-cropper`.
Describe what changed and how you verified it. GitHub Actions runs
both test commands on pull requests.
