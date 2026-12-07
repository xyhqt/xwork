(() => {
    'use strict';
    function configuration() {
        const settings = window.XWORK_CHAT || {};
        if (!settings.url || !settings.oauthClientId) throw new Error('聊天服务暂未开放，请稍后再试。');
        let url;
        try { url = new URL(settings.url); }
        catch { throw new Error('聊天服务地址配置有误，请联系管理员。'); }
        const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
        if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
            url.username || url.password || url.search || url.hash || url.pathname !== '/') {
            throw new Error('聊天服务地址配置有误，请联系管理员。');
        }
        const clientId = String(settings.oauthClientId).trim();
        if (!/^[a-zA-Z0-9._-]{8,200}$/.test(clientId)) throw new Error('聊天服务账号配置有误，请联系管理员。');
        return { origin: url.origin, clientId,
            fastEntry: settings.fastEntry === true,
            entryURL: new URL('/xwork/entry', url).href,
            loginURL: new URL('/oauth/openid', url).href,
            callbackURL: new URL('/oauth/openid/callback', url).href };
    }
    function callbackURL(value, config) {
        const url = new URL(value);
        if (url.origin !== config.origin || url.pathname !== '/oauth/openid/callback' ||
            url.username || url.password || url.hash) {
            throw new Error('授权返回地址不匹配，请联系管理员。');
        }
        return url.href;
    }
    function authorization(details, config, authorizationId, userId) {
        if (details.authorization_id !== authorizationId || details.client?.id !== config.clientId ||
            details.user?.id !== userId || details.redirect_uri !== config.callbackURL) {
            throw new Error('此授权请求不属于当前聊天服务或账号。');
        }
        const scopes = String(details.scope || '').trim().split(/\s+/).filter(Boolean);
        if (!scopes.includes('openid') || scopes.some(scope => !['openid', 'email', 'profile'].includes(scope))) {
            throw new Error('聊天服务请求了不支持的权限，请联系管理员。');
        }
        return scopes;
    }
    window.XworkChatConnection = { configuration, callbackURL, authorization };
})();
