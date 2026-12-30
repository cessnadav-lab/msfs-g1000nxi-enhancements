    // =========================================================================
    // 18. PFD reversionary mode: EIS page and softkeys agree
    // =========================================================================
    // In reversionary mode the PFD has the same Engine / Lean / System pages and softkeys as the MFD.
    // WT sends page selections to both displays, but each display has its own softkeys. So the PFD could
    // come up on the page last used on the MFD (e.g. Lean) while its softkeys say Engine, or keep an engine
    // softkey level after reversionary mode ends. On entering reversionary mode: Engine page (this display
    // only) and root softkeys. On leaving: root softkeys, if an engine level was open.
    const WTE_EIS_MENUS = ['engine-menu', 'lean-menu', 'system-menu', 'fuel-rem-menu'];
    let pfdReversionaryEisInstalled = false;

    /** Goes back to the root softkeys if an engine level is showing. Leaves any other level alone. */
    function wteCloseEisSoftkeys(menuSystem) {
        if (!menuSystem || typeof menuSystem.getMenu !== 'function') return false;
        const current = menuSystem.currentMenu;
        if (!current || !WTE_EIS_MENUS.some(function (name) { return menuSystem.getMenu(name) === current; })) return false;
        menuSystem.clear();
        menuSystem.pushMenu('root');
        return true;
    }

    function installPfdReversionaryEis(binder, isPfd) {
        try {
            if (!(isPfd === undefined ? !!window.g1000nxipfd : isPfd) || pfdReversionaryEisInstalled) return false;
            const reversionary = window.ScreenState && window.ScreenState.REVERSIONARY;
            if (reversionary === undefined || !binder || !binder.bus || !binder.menuSystem) return false;
            const pub = binder.bus.getPublisher();
            let was = false;
            binder.bus.getSubscriber().on('vc_screen_state').handle(function (state) {
                try {
                    const is = !!state && state.current === reversionary;
                    if (is === was) return;
                    was = is;
                    wteCloseEisSoftkeys(binder.menuSystem);
                    if (is) pub.pub('eis_page_select', 0, false, false);    // 0 = EISPageTypes.Engine; not synced to the MFD
                } catch (e) {}
            });
            pfdReversionaryEisInstalled = true;
            return true;
        } catch (e) {
            return false;
        }
    }

    try {
        window.__WTG1000_PFD_REV_EIS__ = { install: installPfdReversionaryEis, closeSoftkeys: wteCloseEisSoftkeys };
    } catch (e) {}
