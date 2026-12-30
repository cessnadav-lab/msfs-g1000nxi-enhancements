    // =========================================================================
    // 15. One-shot voice alerts play once (all aircraft)
    // =========================================================================
    // panel.xml voice alerts marked <Once>True</Once> (e.g. the G36/G58 "TAWS system test OK"):
    // WT's WarningManager.handleWarning starts the sound, then in the same call runs its "turn the
    // one-shot off" path, which stops it at once, so it is never heard. The G1000 starts alert sounds
    // as CONTINUOUS sounds (SoundServerController.startSound, a loop until stopped), so simply dropping
    // the stop makes it loop forever. A non-continuous play request ('sound_server_play_sound') was
    // not heard from the PFD in the sim. Fix: for one-shot alerts, ignore WT's start/stop pair and
    // instead start the sound, then stop it WTE_ONCE_STOP_MS later; a stopped loop finishes its
    // current pass, so it plays exactly once (verified in the sim from the PFD console). Without the
    // event bus, do the same through WT's own start/stop callback. Other alerts are unchanged.
    // WarningManager binds handleWarning per alert when it is constructed, so this is installed at
    // script load and again in onInstalled (which also hands over the bus).
    let voiceOncePatched = false;
    let voiceOncePublisher = null;
    const WTE_ONCE_STOP_MS = 200;

    function setOneShotVoiceAlertBus(bus) {
        try {
            if (bus && typeof bus.getPublisher === 'function') voiceOncePublisher = bus.getPublisher();
        } catch (e) {}
    }

    function wteOneShotSoundCb(cb) {
        return function (warning, active) {
            if (!(warning && warning.once && warning.soundId)) return cb.apply(this, arguments);
            if (!active) return;                                    // its own immediate stop: ignore
            const pub = voiceOncePublisher, id = warning.soundId, self = this;
            if (pub) {
                try {
                    pub.pub('sound_server_start_sound', id, true, false);
                    if (typeof setTimeout === 'function') setTimeout(function () { try { pub.pub('sound_server_stop', id, true, false); } catch (e) {} }, WTE_ONCE_STOP_MS);
                    return;
                } catch (e) {}
            }
            cb.call(self, warning, true);                           // no bus: WT's start, then its stop
            if (typeof setTimeout === 'function') setTimeout(function () { try { cb.call(self, warning, false); } catch (e) {} }, WTE_ONCE_STOP_MS);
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
