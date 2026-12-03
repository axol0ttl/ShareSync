# Repository Guidelines

## Project Structure

SyncShare is a Chrome and Firefox extension for Moodle and OpenEdu. The in-page panel and platform adapters live in `src/assistant/`. Moodle quiz handlers live in `src/content/quiz/`, background messaging and provider requests in `src/background/`, and settings in `src/options/`. Reusable code lives in `src/shared/`.

Edit `src/manifest.cjs` for manifest changes. Styles, icons, and English and Russian locale files live in `src/styles/`, `src/icons/`, and `src/_locales/`. Integration tests live in `tests/`, and README images live in `screenshots/`.

## Build, Test, and Development

- Use Node.js 22 or newer and run `npm ci` to install locked dependencies.
- Run `npm run build:chrome` or `npm run build:firefox` for a production build. Both write to `dist/`, so build the browser you are about to test.
- Run `npm run dev:chrome` or `npm run dev:firefox` to rebuild on file changes. Load `dist/` as an unpacked extension at `chrome://extensions/`, or load `dist/manifest.json` as a temporary add-on at `about:debugging#/runtime/this-firefox`.
- Run `npm test` to build Chrome and run the integration suite. CI also builds Firefox.

## Coding Style and Naming

Use ES modules in browser source and CommonJS in `tests/*.cjs`. Match the surrounding file’s indentation and quotes. For example, `src/assistant/` typically uses two spaces and single quotes, while older Moodle handlers use four spaces and double quotes. Use camelCase for functions and variables and PascalCase for class files such as `Question.js`. Use the ESLint configuration in `.eslintrc.json` when checking browser source.

## Testing

Tests use Node’s `node:test` and jsdom to exercise compiled bundles. Add tests to the relevant feature suite, such as `tests/assistant.cjs` or `tests/catalog.cjs`, with descriptive names that state the expected behavior. Mock network responses and browser APIs. To run one suite after a Chrome build, use `node --test tests/assistant.cjs`.

## Commits and Pull Requests

Write short, imperative commit subjects such as `Restore Moodle suggestions from the SyncShare API`. In pull requests, summarize behavior changes, note which browsers and tests you ran, and link related issues when available. Include screenshots for visible changes. Keep generated builds and provider API keys out of commits.
