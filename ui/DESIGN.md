# Design language for yf-mcp widgets

A widget sits inside someone else's conversation. It should look like part of the
client it is shown in, and the only thing in it that draws the eye should be the data.
The tokens are in [`tokens.css`](tokens.css); every widget starts from them.

## Rules

1. **Host first.** Fonts, background, text colours, borders and corner radius come from
   the client's MCP Apps style variables (`--color-text-primary`, `--font-sans`, …). Each
   token names the host variable first and our fallback second, so a client that sends
   nothing still gets a complete light and dark theme. The page background is
   transparent inline, so the widget sits on the conversation, not in a box.
2. **Colour means data.** No decorative colour. Marks are drawn in the text ink. The
   only hues are `--yf-up` and `--yf-down`, used for direction: the change figure,
   candles and their volume bars. Up is green and down is red; for Japanese, Chinese and
   Korean readers it is the other way round (`data-updown="red-up"`). Direction is never
   colour alone: the change has a sign and an arrow, a candle has its shape.
3. **Text wears text ink.** Three inks (`--yf-ink`, `-2`, `-3`) and three sizes (28, 14,
   12 px; the canvas uses 11 px for axis labels). Values are stronger than their labels.
   Numbers are tabular, in the reader's locale, with the currency named once and no more
   decimals than Yahoo's price hint.
4. **Lines and space.** Hairlines for axes and guides, horizontal guides only, no frame
   around the plot. Spacing is a 4 px scale (`--yf-1` … `--yf-6`). The price line is
   1.75 px; a marker is a dot with a ring of the surface colour.
5. **Controls are text.** A button is its label; the active one gets a quiet fill
   (`--yf-wash`). Hit targets are at least 32 px, with a visible focus ring. Filters sit
   in one row above the plot.
6. **Motion.** 150 ms fades for loading and nothing else; none under
   `prefers-reduced-motion`.
7. **States.** Loading keeps the last chart, dimmed. An error is one calm sentence and a
   Retry button, and leaves the last chart in place when there is one. No data says so.
8. **One axis.** A chart has one value scale. A second measure gets its own band (volume)
   or its own chart.

## Contrast

Checked against the fallback surfaces, `#ffffff` and `#1f1e1d` (WCAG ratio):

| Token | Light | Dark |
| --- | ---: | ---: |
| `--yf-ink` | 17.4 | 14.9 |
| `--yf-ink-2` | 6.5 | 7.8 |
| `--yf-ink-3` | 4.7 | 5.3 |
| `--yf-green` | 5.5 | 7.5 |
| `--yf-red` | 5.5 | 6.6 |

`test/ui-logic.test.js` recomputes these from `tokens.css` and fails under 4.5.

## Adding a widget

Put its sources in `ui/<name>/` (`index.html`, `style.css`, `main.js`), add the name to
`WIDGETS` in `scripts/build-ui.js`, and run `npm run build:ui`. Reuse `chart/bridge.js`
for talking to the host and `chart/format.js` for numbers and dates.
