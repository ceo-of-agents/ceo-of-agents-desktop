# App icon

- `icon.svg`: the master, 1024 x 1024. Edit only by replacing it with a new master. Its background is ink with violet from the top and teal from the bottom, each fading into ink.
- `icon-16.svg`: the pixel-fitted 16 x 16 variant, drawn separately from the master. Used only for the 16 x 16 file (`icon_16x16.png`); the 32 px @2x and every other size come from the master. It follows any change to the master: redraw it when the master changes.
- `icon-1024.png`: render of the master. `scripts/build.mjs` copies it to `dist/` and `npm start` uses it for the Dock icon.
- `icon.ico`: the Windows sizes (16 to 256), used by `npm run package:win`.
- `icon.icns`: all macOS sizes (16 to 1024, plus @2x), each rendered directly from an SVG (16 x 16 from `icon-16.svg`, the rest from `icon.svg`). `npm run package:mac` copies it into the app bundle.

Dithering: in 8 bits a direct render of that gradient shows rings, so for every size drawn from the master the script computes the background in floating point and adds less than one level of seeded noise (the same files on every run). It reads the body rect, the gradient centres, radii and stops from `icon.svg`, and stops with an error if the `#background` group no longer has that shape. Do not export the PNGs from the SVG with another tool.

Regenerate the PNG, `.icns` and `.ico` after a new master: `node scripts/render-icon.mjs` (or `npm run icon`). It uses Electron's Chromium offscreen (no window, no extra dependency) and `iconutil`.
