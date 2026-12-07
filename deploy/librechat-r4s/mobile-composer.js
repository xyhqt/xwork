(() => {
    'use strict';
    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent)
        || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const installed = Symbol.for('xwork.mobileComposer');
    if (!isIOS || window[installed]) return;
    window[installed] = true;

    const triggerSelector = '[data-testid="composer-palette-button"]';
    const searchSelector = 'input[data-testid="composer-palette-search"]';
    const nativeInputFocus = HTMLInputElement.prototype.focus;
    const nativeFocus = HTMLElement.prototype.focus;
    let session = null;
    let frame = 0;

    function palette() {
        if (!session) return null;
        for (const id of (session.trigger.getAttribute('aria-controls') || '').split(/\s+/)) {
            const content = document.getElementById(id);
            if (content?.querySelector(searchSelector)) return content;
        }
        return session.fallbackContent?.isConnected ? session.fallbackContent : null;
    }

    function clear() {
        const content = palette();
        content?.removeAttribute('data-xwork-composer-palette');
        content?.style.removeProperty('--xwork-palette-shift');
        triggerObserver.disconnect();
        positionObserver.disconnect();
        session = null;
    }

    function update() {
        frame = 0;
        if (!session) return;
        if (!session.trigger.isConnected
            || (!session.opening && session.trigger.getAttribute('aria-expanded') !== 'true')) {
            clear();
            return;
        }
        const content = palette();
        const viewport = window.visualViewport;
        if (!content || !viewport || Math.abs(viewport.scale - 1) > 0.01) return;
        content.setAttribute('data-xwork-composer-palette', '');
        // Floating UI owns the anchor and animation. Only compensate when its
        // result lies outside the actually visible area above the iOS keyboard.
        const shift = parseFloat(content.style.getPropertyValue('--xwork-palette-shift')) || 0;
        const rect = content.getBoundingClientRect();
        const top = viewport.offsetTop + 8;
        const bottom = viewport.offsetTop + viewport.height - 8;
        const next = Math.round(100 * Math.max(top - (rect.top - shift), Math.min(0, bottom - (rect.bottom - shift)))) / 100;
        const value = `${next}px`;
        if (content.style.getPropertyValue('--xwork-palette-shift') !== value) {
            content.style.setProperty('--xwork-palette-shift', value);
        }
        if (session.content !== content) {
            session.content = content;
            positionObserver.disconnect();
            positionObserver.observe(content, { attributes: true, attributeFilter: ['style'] });
            if (content.parentElement) {
                positionObserver.observe(content.parentElement, { attributes: true, attributeFilter: ['style'] });
            }
        }
    }

    function schedule() {
        if (!frame) frame = requestAnimationFrame(update);
    }

    const triggerObserver = new MutationObserver(() => {
        if (session?.trigger.getAttribute('aria-expanded') === 'true') session.opening = false;
        schedule();
    });
    const positionObserver = new MutationObserver(schedule);

    function begin(trigger) {
        if (session?.trigger === trigger) return;
        clear();
        session = { trigger, opening: true, searchRequested: false, content: null };
        triggerObserver.observe(trigger, { attributes: true, attributeFilter: ['aria-expanded'] });
    }

    // Ariakit's initialFocus calls this method on the palette search input.
    // Gate only that input, only for a touch-opened session. Redirect before
    // native focus, so the keyboard is never opened and then blurred again.
    Object.defineProperty(HTMLInputElement.prototype, 'focus', {
        configurable: true,
        writable: true,
        value: function (...args) {
            let content = palette();
            // A newly mounted popover can focus its ref before the disclosure's
            // aria-controls update is committed. The focused input identifies
            // that same dialog without depending on the rendering order.
            if (!content && session && this.matches(searchSelector)) {
                const candidate = this.closest('[role="dialog"]');
                const pane = session.trigger.closest('[data-chat-pane]')?.getAttribute('data-chat-pane');
                if (pane == null || candidate?.getAttribute('data-chat-pane-portal') === pane) {
                    content = candidate;
                    session.fallbackContent = content;
                }
            }
            if (session && !session.searchRequested && this.matches(searchSelector) && content?.contains(this)) {
                if (!content.hasAttribute('tabindex')) content.setAttribute('tabindex', '-1');
                nativeFocus.call(content, { preventScroll: true });
                schedule();
                return;
            }
            return Reflect.apply(nativeInputFocus, this, args);
        },
    });

    window.addEventListener('pointerdown', event => {
        const target = event.target instanceof Element ? event.target : null;
        const trigger = target?.closest(triggerSelector);
        if (trigger && !trigger.disabled && trigger.getAttribute('data-upload-shortcut') !== 'false'
            && ['touch', 'pen'].includes(event.pointerType)) {
            begin(trigger);
            return;
        }
        if (!session) return;
        const content = palette();
        const search = content?.querySelector(searchSelector);
        // Tapping the search row, including its icon, is an explicit typing
        // request. Tapping the draft also keeps its ordinary native behavior.
        if (search?.parentElement?.contains(target)) session.searchRequested = true;
        else if (target?.closest('[data-testid="text-input"], textarea')) clear();
    }, true);

    window.addEventListener('click', event => {
        const trigger = event.target instanceof Element ? event.target.closest(triggerSelector) : null;
        if (!session || session.trigger !== trigger) return;
        const focused = document.activeElement;
        if (focused instanceof HTMLElement && trigger.closest('form')?.contains(focused)
            && focused.matches('textarea, input, [contenteditable="true"]')) focused.blur();
        nativeFocus.call(trigger, { preventScroll: true });
        requestAnimationFrame(() => {
            if (session?.trigger === trigger) {
                session.opening = false;
                schedule();
            }
        });
    }, true);

    window.addEventListener('pointercancel', () => {
        if (session?.opening) clear();
    }, true);
    window.addEventListener('keydown', () => {
        if (session) session.searchRequested = true;
    }, true);
    new MutationObserver(() => { if (session) schedule(); })
        .observe(document.body, { childList: true, subtree: true });
    window.visualViewport?.addEventListener('resize', schedule, { passive: true });
    window.visualViewport?.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('animationend', schedule, true);
    window.addEventListener('transitionend', schedule, true);
})();
