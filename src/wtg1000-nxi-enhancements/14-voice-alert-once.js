    // =========================================================================
    // 15. One-shot voice alerts play once (all aircraft)
    // =========================================================================
    // panel.xml voice alerts marked <Once>True</Once> (e.g. the G36/G58 "TAWS system test OK"):
    // WT's WarningManager.handleWarning starts the sound, then in the same call runs its "turn the
    // one-shot off" path, which stops it at once, so it is never heard. The G1000 starts alert sounds
    // as CONTINUOUS sounds (SoundServerController.startSound, a loop until stopped), so simply dropping
    // the stop makes it loop forever. Fix: for one-shot alerts, publish a non-continuous play request
    // instead ('sound_server_play_sound', what SoundServerController.playSound sends; it ends by
    // itself) and ignore both the start and the stop. Without the event bus, fall back to stopping the
    // loop after WTE_ONCE_FALLBACK_MS. Other alerts are unchanged.
    // WarningManager binds handleWarning per alert when it is constructed, so this is installed at
    // script load and again in onInstalled (which also hands over the bus).
    let voiceOncePatched = false;
    let voiceOncePublisher = null;
    const WTE_ONCE_FALLBACK_MS = 3500;

    function setOneShotVoiceAlertBus(bus) {
        try {
            if (bus && typeof bus.getPublisher === 'function') voiceOncePublisher = bus.getPublisher();
        } catch (e) {}
    }

    function wteOneShotSoundCb(cb) {
        return function (warning, active) {
            if (!(warning && warning.once && warning.soundId)) return cb.apply(this, arguments);
            if (!active) return;                                    // its own immediate stop: ignore
            if (voiceOncePublisher) {
                try { voiceOncePublisher.pub('sound_server_play_sound', warning.soundId, true, false); return; } catch (e) {}
            }
            const self = this;
            cb.call(self, warning, true);                           // no bus: loop, then stop it
            if (typeof setTimeout === 'function') setTimeout(function () { try { cb.call(self, warning, false); } catch (e) {} }, WTE_ONCE_FALLBACK_MS);
        };
    }

    function installOneShotVoiceAlertFix(explicitClass) {
        try {
            const cls = explicitClass || (sdk && sdk.WarningManager);
            if (!cls || !cls.prototype || typeof cls.prototype.handleWarning !== 'function') return false;
            const proto = cls.prototype;
            if (proto.__wteOncePatched) { voiceOncePatched = true; return true; }
            const orig = proto.handleWarning;
            proto.handleWarning = function () {
                if (!this.__wteOnceCb && typeof this.soundCb === 'function') {
                    this.soundCb = wteOneShotSoundCb(this.soundCb);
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
        window.__WTG1000_VOICE_ONCE__ = {
            install: installOneShotVoiceAlertFix,
            setBus: setOneShotVoiceAlertBus,
            isPatched: function () { return voiceOncePatched; }
        };
    } catch (e) {}
