# Contributing to `msfs-g1000nxi-enhancements`

Contributions, bug fixes, and aircraft compatibility patches are welcome! All changes to `main` go through a **Pull Request**, automated **CI validation**, and **maintainer code review**.

---

## Development Workflow

1. **Fork** this repository (or create a feature branch if you are a collaborator).
2. **Edit the modular source files** under `src/wtg1000-nxi-enhancements/` — **do not** edit the assembled `wtg1000-nxi-enhancements/html_ui/WTG1000NxiEnhancements/wtg1000-nxi-enhancements.js` directly without updating `src/`.
   - See [src/wtg1000-nxi-enhancements/README.md](src/wtg1000-nxi-enhancements/README.md) for the module layout.
3. **Rebuild the package bundle and `layout.json`** (requires Node.js 18+):
   ```bash
   node scripts/assemble.mjs
   ```
4. **Run the automated validation & regression test suite**:
   ```bash
   node scripts/assemble.mjs --check
   node tests/ci-validate.mjs
   ```
5. **Test live in MSFS 2020 and/or MSFS 2024** by copying `wtg1000-nxi-enhancements/` into your `Community` folder.
6. **Open a Pull Request** targeting `main` and fill out the PR checklist.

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
