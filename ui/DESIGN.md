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
2. **Colour means data.** No decorative colour. The only hues are `--yf-up` and
   `--yf-down`, used for direction: the change figure, and the price line with the wash
   under it, which take the colour of the change the chart shows. A measured stretch
   takes the colour of its own change. Everything else is drawn in the text inks,
   including trading outside regular hours. Up is green and down is red; for Japanese,
   Chinese and Korean readers it is the other way round (`data-updown="red-up"`).
   Direction is never colour alone: every change has a sign and an arrow beside it.
3. **Text wears text ink.** Three inks (`--yf-ink`, `-2`, `-3`) and three sizes (28, 14,
   12 px; the canvas uses 11 px for axis labels). Values are stronger than their labels.
   Numbers are tabular, in the reader's locale, with the currency named once and the
   decimals of Yahoo's price hint (four for a price under 1, which two would show as
   0.00). Words are English or Japanese; digits are Latin in every locale, to match.
4. **Lines and space.** Hairlines for axes and guides, horizontal guides only, no frame
   around the plot. Spacing is a 4 px scale (`--yf-1` … `--yf-6`). The price line is
   1.75 px, a smooth curve through every price that is level at each peak and trough, so
   it never shows a price that was not there. A marker is a dot with a ring of the
   surface colour.
5. **Controls are text.** A button is its label; the active one gets a quiet fill
   (`--yf-wash`). Hit targets are at least 32 px, with a visible focus ring. Filters sit
   in one row above the plot, which scrolls sideways before it wraps.
6. **Motion.** 150 ms fades for loading, and one movement: on a change of range the
   line moves from its old shape into its new one in about a third of a second, quick
   at first and easing to rest, and the scale glides with it: each guide slides from
   where its price was to where it is, the old ones fading as the new ones appear. The dates do the same along the bottom:
   a longer range's dates come in from the side while the old ones close up. Volume
   bars and the dividend and split marks fade from the old to the new. Nothing bounces or draws itself in, and nothing moves
   under `prefers-reduced-motion`.
7. **States.** Loading keeps the last chart, dimmed. An error is one calm sentence and a
   Retry button, and leaves the last chart in place when there is one. No data, or a
   single price, says so. Every row has its height from the first paint, so the widget
   does not grow as its parts arrive.
8. **One axis.** A chart has one value scale. A second measure gets its own band (volume)
   or its own chart.
9. **Figures beside a chart are plain.** A row of facts (open, the year's range, P/E) is a
   small label over a value in the main ink, with no up or down colour and a dash for a
   figure the source lacks. It describes today and does not follow the range on show.

## On a phone

Under 480px wide the same page rearranges itself; there is no second widget.

- The plot runs the full width. Its scale moves inside it, at the left over each guide,
  so the latest price at the right stays clear.
- The ranges sit under the plot as one row of equal pills, 36px tall, in reach of a thumb.
- The figures are a short list in two columns, label left and value right.
- The heading is the readout. A tap shows that point's price, change and date there; a
  drag with one finger measures a stretch and shows its change and dates. No box floats
  over the line under the finger.
- Nothing is painted in the surface's colour: the page is transparent, and a host's
  background is not always the colour it names.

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
