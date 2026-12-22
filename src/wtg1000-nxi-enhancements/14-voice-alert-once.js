    // =========================================================================
    // 15. One-shot voice alerts actually sound (all aircraft)
    // =========================================================================
    // panel.xml voice alerts marked <Once>True</Once> (e.g. the G36/G58 "TAWS system test OK") never
    // play: WT's WarningManager.handleWarning starts the sound, then, in the same call, runs its
    // "turn the one-shot off" path (handleWarning(index, 0)), which calls the sound callback with
    // active = false and stops the sound immediately. Fix: drop that stop for one-shot alerts, so the
    // sound plays to its end (a one-shot sound event ends by itself). Everything else is unchanged.
    // WarningManager binds handleWarning per alert when it is constructed, so this must be installed
    // before the PFD renders its warning display: done at script load and again in onInstalled.
    let voiceOncePatched = false;

    function installOneShotVoiceAlertFix(explicitClass) {
        try {
            const cls = explicitClass || (sdk && sdk.WarningManager);
            if (!cls || !cls.prototype || typeof cls.prototype.handleWarning !== 'function') return false;
            const proto = cls.prototype;
            if (proto.__wteOncePatched) { voiceOncePatched = true; return true; }
            const orig = proto.handleWarning;
            proto.handleWarning = function () {
                if (!this.__wteOnceCb && typeof this.soundCb === 'function') {
                    const cb = this.soundCb;
                    this.soundCb = function (warning, active) {
                        if (!active && warning && warning.once) return;     // let a one-shot finish
                        return cb.apply(this, arguments);
                    };
                    this.__wteOnceCb = true;
                }
                return orig.apply(this, arguments);
            };
            proto.__wteOncePatched = true;
            voiceOncePatched = true;
            return true;
        } catch (e) {
            return false;
        }
    }

    installOneShotVoiceAlertFix();

    try {
        window.__WTG1000_VOICE_ONCE__ = { install: installOneShotVoiceAlertFix, isPatched: function () { return voiceOncePatched; } };
    } catch (e) {}
