/** Saved palettes apply early on every first-party page, without requiring shell DOM. */
(function (global) {
    'use strict';
    const document = global.document;
    if (!document || !document.getElementById) return;
    let theme = 'midnight', raw = '';
    try {
        theme = global.localStorage.getItem('graip_theme') || 'midnight';
        raw = global.localStorage.getItem('graip_workspace') || '';
    } catch (_) { /* optional storage */ }
    const link = document.getElementById('css-theme-link');
    if (link && theme !== 'default') {
        link.href = `/assets/css/themes/${theme}.css`;
    }
    // CR9-15: the Reduced Motion classes follow the saved setting, also when another window changes it.
    function applyReduceMotion() {
        const on = (() => {
            try { return global.localStorage.getItem('graip_reduceMotion') === 'yes'; } catch (_) { return false; }
        })();
        document.documentElement.classList.toggle('graip-reduced-motion', on);
        document.documentElement.classList.toggle('reduce-motion', on);
    }
    function apply() {
        const C = global.GraipWorkspaceCore;
        if (!C || !document.documentElement) return;
        const prefs = C.parse(raw);
        C.variables.forEach(key => document.documentElement.style.removeProperty(key));
        if (prefs.look !== 'Existing') {
            const light = prefs.look === 'Light' || (prefs.look === 'System' && global.matchMedia && global.matchMedia('(prefers-color-scheme: light)').matches);
            Object.entries({...C.palette(prefs.accent,light),...prefs.advanced}).forEach(([key,value]) => document.documentElement.style.setProperty(key,value));
        }
        if (document.createElement && document.head) {
            let style = document.getElementById('ws-page-font');
            if (!style) { style = document.createElement('style'); style.id = 'ws-page-font'; document.head.appendChild(style); }
            // CR-11: a font name is used only when it is plain (letters, digits, spaces, dots, dashes).
            const fontName = typeof prefs.font === 'string' && /^[\w .-]{1,60}$/.test(prefs.font) ? prefs.font : '';
            style.textContent = fontName ? 'body,button,input,select,textarea,p,h1,h2,h3,a,span {font-family:"'+fontName+'",sans-serif}' : '';
            document.documentElement.classList.toggle('ws-custom-font', !!fontName);
            // pages/browser.html and other sub-pages read --ws-font; set it here, remove it when no font is saved.
            if (fontName) document.documentElement.style.setProperty('--ws-font', '"' + fontName + '", sans-serif');
            else document.documentElement.style.removeProperty('--ws-font');
            // Mirror the shell's font-link behavior so non-bundled fonts load
            // on sub-pages too, instead of silently falling back.
            const bundled = ['onest','inter','geist','lexend','figree','jakarta','google sans','gg sans','funnel sans','quicksand','rubik','manrope','sora','space grotesk','interotf','sfc'];
            let font = document.getElementById('ws-google-font');
            if (fontName && !bundled.includes(fontName.toLowerCase())) {
                if (!font) { font = document.createElement('link'); font.id = 'ws-google-font'; font.rel = 'stylesheet'; document.head.appendChild(font); }
                font.href = 'https://fonts.googleapis.com/css2?family=' + encodeURIComponent(fontName) + '&display=swap';
            } else if (font) { font.remove(); }
        }
        applyReduceMotion();
    }
    if (global.GraipWorkspaceCore) apply();
    else if (raw && document.createElement && document.head) {
        const script = document.createElement('script');
        script.src = '/assets/js/workspace-core.js'; script.onload = apply;
        document.head.appendChild(script);
    }
    let coreLoading = false;
    function loadCore() {
        if (global.GraipWorkspaceCore || coreLoading || !document.createElement || !document.head) return;
        coreLoading = true;
        const script = document.createElement('script');
        script.src = '/assets/js/workspace-core.js';
        script.onload = () => { coreLoading = false; apply(); };
        script.onerror = () => { coreLoading = false; };
        document.head.appendChild(script);
    }
    if (global.addEventListener) global.addEventListener('storage',event => {
        if (event.key === 'graip_workspace') {
            raw = event.newValue || '';
            if (global.GraipWorkspaceCore) apply();
            else loadCore(); // first update may arrive before the injected core finishes
        }
        if (event.key === 'graip_reduceMotion') applyReduceMotion();
        if (event.key === 'graip_theme' && link) { const name = event.newValue || 'midnight'; link.href = name === 'default' ? '/assets/css/colors.css' : `/assets/css/themes/${name}.css`; }
    });
    if (global.matchMedia) {
        const media = global.matchMedia('(prefers-color-scheme: light)');
        if (media.addEventListener) media.addEventListener('change',apply);
    }
})(typeof globalThis !== 'undefined' ? globalThis : this);
