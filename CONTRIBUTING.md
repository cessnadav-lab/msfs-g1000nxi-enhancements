# Contributing to `msfs-g1000nxi-enhancements`

Contributions, bug fixes, and aircraft compatibility patches are welcome! All changes to `main` go through a **Pull Request**, automated **`validate` CI checks**, and **maintainer code review**.

## Quick Start

1. **Fork & clone** the repository:
   ```bash
   git clone https://github.com/<your-username>/msfs-g1000nxi-enhancements.git
   cd msfs-g1000nxi-enhancements
   git checkout -b fix/my-change
   ```
2. **Edit the modular source files** under [`src/wtg1000-nxi-enhancements/`](src/wtg1000-nxi-enhancements/README.md) — **do not** edit the assembled `wtg1000-nxi-enhancements/html_ui/WTG1000NxiEnhancements/wtg1000-nxi-enhancements.js` directly.
3. **Rebuild the package bundle & run validation** (requires Node.js 18+):
   ```bash
   node scripts/assemble.mjs
   node scripts/assemble.mjs --check
   node tests/ci-validate.mjs
   ```
4. **Test in MSFS 2020 / MSFS 2024** by copying the `wtg1000-nxi-enhancements/` folder into your `Community` directory.
5. **Commit, push, and open a Pull Request** targeting `main` on [`slavadon/msfs-g1000nxi-enhancements`](https://github.com/slavadon/msfs-g1000nxi-enhancements) and fill out the PR checklist with the aircraft & sim version you tested. GitHub Actions will automatically run `validate`, and once green and approved, your PR can be merged.

---

## Engineering Guidelines

- **Zero Official Files Modified:** Never modify or redistribute Official MSFS package files; everything must live inside the standalone `wtg1000-nxi-enhancements` plugin.
- **Dual Compatibility (MSFS 2020 & MSFS 2024):** Account for differences between `WTG1000` (v1) and `WTG1000v2` (v2) — for example, `AltitudeSelectManager` `isInitialized` handling, `DataStorage` persistence, and double-column EIS layouts.
- **Strict Airframe Gating & Upstream-Yielding Guards:**
  - Any aircraft-specific fix must be strictly gated to that airframe (e.g., `TITLE` / `ATC MODEL` / engine count) so it is a 100% no-op on every other aircraft.
  - Whenever possible, add a feature-detection guard so the patch yields automatically if Working Title or the aircraft developer fixes the issue upstream.
- **Package File Rules:**
  - `layout.json` **must** be UTF-8 **without** BOM (first byte `{` / `0x7B`) with exact file sizes.
  - `manifest.json` **must** be pure ASCII valid JSON.
  - Running `node scripts/assemble.mjs` enforces both automatically.
