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
yarn format:check
yarn test
```

`yarn lint` runs Oxlint on the TypeScript source, root declaration file, CommonJS
tests, the packed consumer in `test/consumer.ts`, TypeScript type tests,
release scripts in `.github/scripts`, and the
VitePress configuration in `docs/.vitepress/config.mjs`. The rules
in `.oxlintrc.json` apply locally and in CI, and lint warnings fail the check.
Remove unused `oxlint-disable` and `eslint-disable` comments before submitting a change.
Use strict equality operators (`===` and `!==`) in all linted files.
Return a value on every path in callbacks for array methods such as `map`,
`filter`, and `reduce`. Use `forEach` for side effects.
Check optional values before arithmetic. For example, use `(box?.width ?? 0) * 2`
when a missing width should count as zero.
Oxlint rejects undefined variables in CommonJS files and the VitePress config.
If a new test uses browser globals through jsdom or Playwright, add it to the
browser override in `.oxlintrc.json`.
`yarn format:check` checks those files with Prettier. Run `yarn format` to apply the
formatting. `yarn test` builds the TypeScript package and runs the Node.js test
suite with coverage thresholds. It also type-checks every `.ts` file directly in
`test-typings/`. Name new type tests `*.types.ts` to match the existing files.
For negative type tests, use `@ts-expect-error` with a description of the expected
error. Oxlint rejects `@ts-ignore`, `@ts-nocheck`, and bare `@ts-expect-error` directives.

Component tests live in
[test/component.test.cjs](test/component.test.cjs).
Run `yarn test:peer-compatibility` for the packed-package compatibility check,
which downloads peer dependencies from the npm registry.

Run `yarn playwright install --only-shell chromium` once, then use
`yarn test:browser` to exercise cropping under Trusted Types enforcement.

## Publish the documentation

The **Documentation** workflow builds the VitePress site on pull requests and
pushes to `master` that change `docs/` or the workflow. It skips deployment
until GitHub Pages uses GitHub Actions as its publishing source.

1. In the repository, open **Settings → Pages**. Under **Build and deployment**,
   set **Source** to **GitHub Actions**.
2. Open **Actions → Documentation → Run workflow**, select `master`, and click
   **Run workflow** to publish the current docs without another push.

## Package a release

The package workflow runs when a `v<version>` tag is pushed. It checks that the
tag matches `package.json`, builds and tests the package, then makes the npm
tarball and generated release notes available from the workflow run's artifacts.
The notes list non-merge commits since the previous version tag on the release
commit's first-parent history. For the first tagged release, they cover the full
history.

## Open a pull request

Create a branch in your fork, make the change, and run the checks above.
Open a pull request against `master` in `unhappychoice/cycle-cropper`.
Describe what changed and how you verified it. GitHub Actions runs
lint, formatting checks, unit tests, and packed-consumer checks on pull requests
and pushes to `master`. The packed-consumer checks reuse the output built by `yarn test`.
