(() => {
    'use strict';
    const $ = id => document.getElementById(id);
    const status = $('chat-authorization-status');
    const login = $('chat-authorization-login'), retry = $('chat-authorization-retry');
    const back = $('chat-authorization-back'), backLink = $('chat-back-link');
    const panel = $('chat-authorization-panel'), progress = $('chat-connection-progress');
    const authorizationId = new URLSearchParams(location.search).get('authorization_id');
    let generation = 0, accountId = window.XworkAuth.getUser()?.id, stopped = false;

    function show(text, action) {
        login.hidden = action !== login;
        retry.hidden = action !== retry;
        back.hidden = action !== back;
        backLink.hidden = action === back;
        status.textContent = text;
        status.classList.toggle('error', action !== login);
        progress.hidden = true;
        panel.hidden = false;
        if (action === back) stopped = true;
    }

    async function handleError(error, readingUser = false) {
        const expired = error?.status === 401 || ['bad_jwt', 'session_expired', 'session_not_found',
            'refresh_token_not_found'].includes(error?.code) || (readingUser && error?.status === 403);
        if (expired || error?.name === 'AuthSessionMissingError') {
            show('登录已过期，请重新登录后继续聊天。', login);
            if (window.XworkAuth.isSignedIn()) await window.XworkAuth.expire();
        } else if (!readingUser && (!error || [400, 403, 404, 410, 422].includes(error.status))) {
            show('授权请求已失效或无法使用，请回到 Xwork 重新进入聊天。', back);
        } else {
            show('暂时无法连接授权服务，请检查网络后重试。', retry);
        }
    }

    async function load() {
        if (stopped) return;
        const ticket = ++generation;
        panel.hidden = true;
        progress.hidden = false;
        if (!authorizationId || !/^[a-zA-Z0-9_-]{8,200}$/.test(authorizationId)) {
            show('授权链接无效，请回到 Xwork 重新进入聊天。', back);
            return;
        }
        let config;
        try { config = window.XworkChatConnection.configuration(); }
        catch (error) { show(error.message, back); return; }

        try {
            const sdk = await window.XworkAuth.getClient();
            if (ticket !== generation) return;
            const { data, error } = await sdk.auth.getUser();
            if (ticket !== generation) return;
            if (error) { await handleError(error, true); return; }
            if (!data?.user) { show('请先使用受邀邮箱登录，随后继续连接聊天。', login); return; }
            const userId = data.user.id;
            const details = await sdk.auth.oauth.getAuthorizationDetails(authorizationId);
            if (ticket !== generation) return;
            if (details.error || !details.data) { await handleError(details.error); return; }

            let redirectURL = details.data.redirect_url;
            if ('authorization_id' in details.data) {
                try { window.XworkChatConnection.authorization(details.data, config, authorizationId, userId); }
                catch (error) { show(error.message, back); return; }
                const current = await sdk.auth.getUser();
                if (ticket !== generation) return;
                if (current.error) { await handleError(current.error, true); return; }
                if (current.data?.user?.id !== userId || window.XworkAuth.getUser()?.id !== userId) {
                    show('账号已改变，请从 Xwork 重新进入聊天。', back);
                    return;
                }
                const result = await sdk.auth.oauth.approveAuthorization(authorizationId, { skipBrowserRedirect: true });
                if (ticket !== generation) return;
                if (result.error || !result.data) { await handleError(result.error); return; }
                redirectURL = result.data.redirect_url;
            }
            try { location.replace(window.XworkChatConnection.callbackURL(redirectURL, config)); }
            catch { show('授权返回地址有误，请回到 Xwork 重新进入聊天。', back); }
        } catch (error) {
            if (ticket === generation) await handleError(error);
        }
    }

    login.addEventListener('click', () => window.XworkAuth.open());
    retry.addEventListener('click', load);
    let previousUser = accountId;
    window.addEventListener('xwork-auth-change', () => {
        const next = window.XworkAuth.getUser()?.id;
        if (stopped || next === accountId) return;
        accountId = next;
        ++generation; // Invalidate before an outstanding SDK request can redirect.
        if (next && previousUser && next !== previousUser) {
            show('账号已切换，请从 Xwork 重新进入聊天。', back);
            return;
        }
        if (next) previousUser = next;
        // The SDK holds its auth lock until this event returns.
        setTimeout(load, 0);
    });
    load();
})();
