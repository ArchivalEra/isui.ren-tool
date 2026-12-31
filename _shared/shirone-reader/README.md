# shirone-reader

Framework-agnostic, zero-dependency Material 3 Expressive reader CSS + JS shell (MIT).

- **Source home**: `_shared/shirone-reader/` in [`ArchivalEra/isui.ren-tool`](https://github.com/ArchivalEra/isui.ren-tool/tree/main/_shared/shirone-reader) (non-served package collection; runtime assets are copied to `dist/assets/shirone-reader/` via `site/pages.json`).
- **Tarball boundary**: published package ships only `src/`, `locales/`, `LICENSE`, and `README.md` under MIT.
- **i18n**: flat JSON locale packs (`locales/en-US.json`, `locales/zh-CN.json`) with strict validation, duplicate-key detection (`findDuplicateJsonKeys`), POSIX/BCP 47 normalization (`normalizeLocaleTag`), fallback chains (`getLocaleFallbackChain`), and `Intl.PluralRules` support (`formatMessage` / `createTranslator`). Pass custom packs via `localeJson` (in `renderShell` / `renderToolShell` / `window.SHIRONE_READER_CONFIG`) or `messages` overrides.
- **Historical repo**: `ArchivalEra/shirone-reader` (archived read-only to preserve legacy release tarball URLs).
