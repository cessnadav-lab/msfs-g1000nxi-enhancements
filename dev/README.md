# EIS harness: run the plugin's gauges in a browser, no sim

Edit a file in `src/wtg1000-nxi-enhancements/`, save, and the open page reloads with your change in about a second. Sliders stand in for the sim's SimVars.

```
node dev/serve.mjs            # Node 18+, no npm install needed
# open http://localhost:5173  (use --port N for another port)
```

## What runs for real, and what's a stand-in

| Real (the plugin's own source, unmodified) | Stand-in (`dev/`) |
|---|---|
| Aircraft checks (`isBonanzaG36Airframe`, `isBaronG58Airframe`) | `SimVar` → the sliders (`wt-shim.js`) |
| `applyBonanzaG36EisFixes`, `applyBaronG58TwinDials`, `ensure…LeanAndSystemPages` | WT's `XMLGaugeColumn` renderer, logic host and panel-XML parser |
| The column dispatch the plugin installs on `XMLGaugeColumn` | WT's bar gauges, redrawn from `HorizontalBarGauge.tsx` geometry |
| G36 single dials, Baron twin dials, leaning pointer, all decorators | Stock gauge configs (`fixtures.js`: G36 from the 2024 panel.xml; Baron partly approximate) |
| The G36 ENDUR formatter and the plugin's Lean/System page XML | Stock WT round dials, vertical bars and cylinder bar graphs: labelled placeholders |

`/dev-bundle.js` is assembled on every request straight from `src/`, in the same order as `scripts/assemble.mjs`, plus a `window.__WTE_DEV__` object exposing every top-level function and const. That's handy in the DevTools console: e.g. `__WTE_DEV__.wteG36LeaningTarget(6000, 2700, 25, false)`. Nothing is written to disk, and the real package bundle is untouched. Run `node scripts/assemble.mjs` as usual before committing.

## Limits
- It's Chrome, not the sim's Coherent GT engine: run `node tests/ci-validate.mjs` and keep to the syntax the bundle already uses (no `?.` / `??`).
- WT's own components (round dials, cylinder gauges, real text rows, menus/softkeys) aren't simulated. Final checks still happen in the sim.
- A new aircraft needs a fixture in `fixtures.js` and an entry in the `render()` switch in `harness.js`.
