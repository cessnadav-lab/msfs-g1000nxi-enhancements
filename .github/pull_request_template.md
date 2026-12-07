## Summary
<!-- Briefly describe what this PR fixes or adds, and link any related issue (e.g. Fixes #123). -->

## Scope
- [ ] Core G1000 NXi fix / enhancement (`src/wtg1000-nxi-enhancements/01–08`)
- [ ] Aircraft-specific patch (`src/wtg1000-nxi-enhancements/09–10`, gated to that airframe)
- [ ] Documentation / CI / tooling only

## Validation Checklist
- [ ] Edited modular source files under `src/wtg1000-nxi-enhancements/` (not only the assembled bundle)
- [ ] Ran `node scripts/assemble.mjs` to update the bundle and `layout.json`
- [ ] Ran `node tests/ci-validate.mjs` locally (all checks passed)
- [ ] Verified in simulator without regressions on other aircraft

## Simulator Testing
- **Simulator(s) tested:** <!-- e.g. MSFS 2020 / MSFS 2024 -->
- **Aircraft tested:** <!-- e.g. Asobo C172 G1000, Baron G58, COWS DA42, Carenado CT182T -->
- **Screenshots / notes:** <!-- Optional -->
