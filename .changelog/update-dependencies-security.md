---
bump: minor
packages: [root, root-cms]
pr: 1724
---

update major dependencies and fix security advisories

**Sass 2.0 upgrade note (`sass-embedded` 1.x → 2.3.0):** Dart Sass 2.0 removes several deprecated SCSS features—some of which produce invalid CSS silently instead of failing the build:

- **`/` is no longer division** (`$a / 2` now emits a slash-separated list). Switch to `math.div()` or `calc()`, or run `npx sass-migrator division "**/*.scss"`.
- **Legacy color functions were removed** (`darken()`, `lighten()`, `saturate()`, `desaturate()`, `transparentize()`, `fade-in()`, `fade-out()`, `red()`, `green()`, `blue()`, `hue()`, `saturation()`, `lightness()`, `alpha()`, `opacity()`, etc.). Switch to `color.adjust()` / `color.scale()` / `color.channel()`, or run `npx sass-migrator color-space "**/*.scss"`.
- **The current working directory is no longer an implicit load path.** Use relative `@use`/`@import` paths or set `vite.css.preprocessorOptions.scss.loadPaths: ['.']` in `root.config.ts`.
- **Stricter syntax:** `@elseif` (use `@else if`), adjacent compound selectors without whitespace (`[class]a`), ambiguous `$a -$b` spacing, and bogus combinators (`.foo + ~ a`) are now compile errors.

See the [Dart Sass 2.0 breaking changes](https://sass-lang.com/documentation/breaking-changes/) for full migration details.
