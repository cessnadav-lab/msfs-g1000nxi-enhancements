    let hasInstalledPluginInstance = false;

    class WTG1000NxiEnhancementsPlugin extends BasePlugin {
        onPageSelectMenuSystemInitialized() {
            try {
                try {
                    const supFn = BasePlugin.prototype && BasePlugin.prototype.onPageSelectMenuSystemInitialized;
                    if (typeof supFn === 'function') {
                        supFn.call(this);
                    }
                } catch (e) {}
                if (shouldInstallG1000Enhancements && this.binder && this.binder.pageSelectMenuSystem) {
                    activateMediumPageSelectEntries(this.binder.pageSelectMenuSystem);
                }
            } catch (e) {}
        }

        onMenuSystemInitialized() {
            try {
                try {
                    const supFn = BasePlugin.prototype && BasePlugin.prototype.onMenuSystemInitialized;
                    if (typeof supFn === 'function') {
                        supFn.call(this);
                    }
                } catch (e) {}
                if (shouldInstallG1000Enhancements && this.binder && this.binder.menuSystem) {
                    installEasyUsabilityMenuHooks(this.binder.menuSystem);
                    patchAirframeFuelRemMenuPresets(this.binder.menuSystem);
                    installPfdReversionaryEis(this.binder);
                    if (typeof onFailureEngineMenuSystemInitialized === 'function') {
                        onFailureEngineMenuSystemInitialized(this.binder.menuSystem);
                    }
                }
                if (shouldInstallG1000Enhancements && this.binder && this.binder.viewService) {
                    registerMediumMfdPages(this.binder.viewService);
                }
            } catch (e) {}
        }

        onViewServiceInitialized() {
            try {
                try {
                    const supFn = BasePlugin.prototype && BasePlugin.prototype.onViewServiceInitialized;
                    if (typeof supFn === 'function') {
                        supFn.call(this);
                    }
                } catch (e) {}
                if (shouldInstallG1000Enhancements && this.binder && this.binder.viewService) {
                    wireSubmenuViewService(this.binder.viewService);
                    registerMediumMfdPages(this.binder.viewService);
                }
            } catch (e) {}
        }

        onInstalled() {
            try {
                if (!shouldInstallG1000Enhancements || hasInstalledPluginInstance) {
                    return;
                }
                hasInstalledPluginInstance = true;
                const binder = this.binder;
                ensureBaronG58EisLeanAndSystemPages();
                applyBaronG58TwinDials();
                ensureBonanzaG36EisLeanAndSystemPages();
                applyBonanzaG36EisFixes();
                installTawsDontSinkTakeoffOnly();
                applyG36G58CasFixes();
                applyG36G58GearHorn();
                setOneShotVoiceAlertBus(this.binder && this.binder.bus);
                installOneShotVoiceAlertFix();
                installLeanAssistPeakFix();
                applyBaronTwinCylinderLayout();
                installFuelTotalizerGroundSync(this.binder && this.binder.bus);
                try { installG36G58DisplayPower(); } catch (e) {}
                applyCarenadoCT182TVSpeedDefaults();
                applyCarenadoCT182TEisFixes();
                if (binder && binder.fms) {
                    installFmsMissedApproachFix(binder.fms);
                }
                patchLNavComputerPrototype();
                patchFmsUtilsArrowDisplay();
                patchSelectApproachUi();
                installWaypointSubmenuSupport(binder);
                installEasyUsabilityBusHooks(binder);
                installMediumUsabilitySupport(binder);
                installAltOuterKnobApproachSnap();
                installIlsNavToNavFix(binder);
                installAvionicsFailureSystem(binder);
                installNavComEnhancements(binder);
                safeSetSimVar('L:WTG1000_MOD_ALIVE', 'Number', 832);
                safeSetSimVar('L:CT182T_PLUGIN_ALIVE', 'Number', 832);
            } catch (e) {
                console.error('WTG1000NxiEnhancementsPlugin: onInstalled error', e);
            }
        }
    }

    sdk.registerPlugin(WTG1000NxiEnhancementsPlugin);
})();
