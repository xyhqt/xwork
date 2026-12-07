(() => {
    'use strict';

    // iOS can shrink only the visual viewport when showing the keyboard, even
    // with interactive-widget=resizes-content. Keep the chat shell inside it.
    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent)
        || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const viewport = window.visualViewport;
    const root = document.getElementById('root');
    if (!isIOS || !viewport || !root) return;

    const html = document.documentElement;
    let shell = null;
    let frame = 0;
    const settleTimers = new Set();
    const shellObserver = new MutationObserver(schedule);

    function findShell() {
        // Only the signed-in chat layout is changed. Preserve the banner's
        // height deduction rather than forcing every full-height element.
        const main = root.querySelector('[data-testid="app-pane"]')
            || document.getElementById('main-content');
        for (let node = main; node && node !== root; node = node.parentElement) {
            if (node.style.height.includes('100dvh')) return node;
        }
        return null;
    }

    function update() {
        frame = 0;
        if (!shell?.isConnected) {
            shellObserver.disconnect();
            shell = findShell();
            if (shell) shellObserver.observe(shell, { attributes: true, attributeFilter: ['style'] });
        }
        html.toggleAttribute('data-xwork-ios-viewport', Boolean(shell));
        if (!shell) return;

        // Pinch zoom changes these metrics too. Let Safari magnify and pan the
        // existing layout instead of shrinking the app a second time.
        if (Math.abs(viewport.scale - 1) > 0.01) return;
        if (!Number.isFinite(viewport.height) || viewport.height <= 0) return;

        const height = `${viewport.height}px`;
        const top = `${Math.max(0, viewport.offsetTop)}px`;
        const shellHeight = shell.style.height.replaceAll('100dvh', 'var(--xwork-viewport-height)');
        for (const [name, value] of [
            ['--xwork-viewport-height', height],
            ['--xwork-viewport-top', top],
        ]) {
            if (html.style.getPropertyValue(name) !== value) html.style.setProperty(name, value);
        }
        if (shell.style.getPropertyValue('--xwork-shell-height') !== shellHeight) {
            shell.style.setProperty('--xwork-shell-height', shellHeight);
        }
        shell.setAttribute('data-xwork-viewport-shell', '');
    }

    function schedule() {
        if (!frame) frame = window.requestAnimationFrame(update);
    }

    function settle() {
        schedule();
        // WebKit can report the final keyboard height after focus/blur. Read
        // again after the animation, including keyboard dismissal and rotation.
        for (const timer of settleTimers) window.clearTimeout(timer);
        settleTimers.clear();
        for (const delay of [100, 350, 700]) {
            const timer = window.setTimeout(() => {
                settleTimers.delete(timer);
                schedule();
            }, delay);
            settleTimers.add(timer);
        }
    }

    const rootObserver = new MutationObserver(() => {
        if (!shell?.isConnected) schedule();
    });
    rootObserver.observe(root, { childList: true, subtree: true });
    viewport.addEventListener('resize', schedule, { passive: true });
    viewport.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', settle, { passive: true });
    window.addEventListener('orientationchange', settle, { passive: true });
    window.addEventListener('pageshow', settle);
    document.addEventListener('focusin', settle);
    document.addEventListener('focusout', settle);
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) settle();
    });
    update();
})();
