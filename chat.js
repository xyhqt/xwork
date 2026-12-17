(() => {
    'use strict';
    const launch = document.getElementById('chat-launch');
    const status = document.getElementById('chat-status');
    const lite = window.location.origin === 'https://tools.xyh.com.de' && window.XWORK_CHAT?.lite === true;
    let activeEntry = null;
    async function enter(config, entry) {
        const current = () => activeEntry === entry && window.XworkAuth.getUser()?.id === entry.userId && window.XworkAuth.isSignedIn();
        let leaving = false;
        try {
            const token = await window.XworkAuth.getToken();
            if (!current()) return;
            const headers = { Authorization: `Bearer ${token}` };
            if (new URL(config.entryURL).hostname.endsWith('.ngrok-free.dev')) headers['ngrok-skip-browser-warning'] = '1';
            const direct = window.location.origin === 'https://tools.xyh.com.de' &&
                config.entryURL === 'https://chat.xyh.com.de/xwork/entry';
            const response = await fetch(direct ? config.entryURL + '?resume=1' : config.entryURL, {
                method: 'POST', credentials: direct ? 'include' : 'omit', mode: 'cors',
                redirect: 'error', headers, signal: AbortSignal.timeout(10000) });
            if (!response.ok) throw new Error('Entry verification unavailable');
            const data = await response.json();
            if (!current()) return;
            if (direct && data.resumed === true) {
                window.location.assign('https://chat.xyh.com.de/c/new');
                leaving = true;
                return;
            }
            const target = new URL(data.entryURL);
            if (target.origin !== config.origin || target.pathname !== '/xwork/entry/continue' ||
                target.username || target.password || target.hash || target.searchParams.size !== 1 || !target.searchParams.has('state') ||
                !/^[a-zA-Z0-9_-]{24,64}$/.test(target.searchParams.get('state') || '')) throw new Error('Invalid entry destination');
            window.location.assign(target.href);
            leaving = true;
        } catch {
            if (current()) {
                status.textContent = '正在通过登录页连接聊天…';
                window.location.assign(config.loginURL);
                leaving = true;
            }
        } finally { if (!leaving && activeEntry === entry) cancel(); }
    }
    function cancel() {
        activeEntry = null;
        render();
    }
    function open() {
        if (!window.XworkAuth.isSignedIn()) return false;
        if (lite) {
            window.location.assign('/chat-lite/');
            return true;
        }
        if (activeEntry) return true;
        try {
            const config = window.XworkChatConnection.configuration();
            if (config.fastEntry) {
                activeEntry = { userId: window.XworkAuth.getUser()?.id };
                render();
                void enter(config, activeEntry);
                return true;
            }
            window.location.assign(config.loginURL);
            return true;
        } catch (error) {
            status.textContent = error.message;
            status.classList.add('error');
            return false;
        }
    }
    function render() {
        launch.hidden = true;
        launch.removeAttribute('href');
        status.classList.remove('error');
        if (!window.XworkAuth.isSignedIn()) return;
        if (lite) {
            launch.href = '/chat-lite/';
            launch.hidden = false;
            status.textContent = '已登录，可直接开始聊天。';
            return;
        }
        try {
            const config = window.XworkChatConnection.configuration();
            launch.href = config.loginURL;
            launch.hidden = !!activeEntry;
            status.textContent = activeEntry ? '正在连接聊天…' : '使用当前账号自动连接聊天，无需再次确认。';
        } catch (error) { status.textContent = error.message; status.classList.add('error'); }
    }
    window.XworkChat = { open, cancel };
    launch.addEventListener('click', event => {
        if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        if (open()) event.preventDefault();
    });
    window.addEventListener('xwork-auth-change', () => {
        if (activeEntry && activeEntry.userId !== window.XworkAuth.getUser()?.id) cancel();
        else render();
    });
    window.addEventListener('pageshow', cancel);
    render();
})();
