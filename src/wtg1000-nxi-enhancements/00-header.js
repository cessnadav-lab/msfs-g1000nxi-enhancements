/**
 * Garmin G1000 NXi Real-World Avionics Enhancements for MSFS 2020 & MSFS 2024 (WTG1000 / WTG1000v2)
 * Version: 2.2.7 (Build 827)
 *
 * Standalone global WTG1000 AvionicsPlugin supporting all G1000 NXi aircraft
 * (Asobo Cessna 172 Skyhawk G1000, Carenado CT182T, C208B, G36, G58, DA40NG, DA42, DA62, SR22, FSR500, etc.)
 * without modifying any Official MSFS package files.
 */
(function () {
    const sdk = window.msfssdk;
    if (!sdk || typeof sdk.registerPlugin !== 'function') {
        return;
    }

    const g1000Mod = window.g1000nxipfd || window.g1000nximfd || {};
    const BasePlugin = g1000Mod.G1000AvionicsPlugin || sdk.AvionicsPlugin;
    if (!BasePlugin) {
        return;
    }

    const shouldInstallG1000Enhancements = !window.__WTG1000_NXI_ENHANCEMENTS_VER__;
    if (shouldInstallG1000Enhancements) {
        window.__WTG1000_NXI_ENHANCEMENTS_VER__ = 827;
    }
