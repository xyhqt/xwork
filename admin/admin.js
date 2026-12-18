(() => {
    'use strict';
    const $ = id => document.getElementById(id);
    const names = { overview: '总览', users: '用户与权限', downloads: '下载统计', images: '图片管理', ai: '旧版 AI 管理', lite: '新版聊天', settings: '下载额度', audit: '操作记录' };
    const apiOrigin = String(window.XWORK_IMAGE_API || '').replace(/\/$/, '');
    let snapshot = null, identity = '', generation = 0, loading = false, saving = false, dirty = false, toastTimer;
    const images = window.XworkAdminImages({ api, notify, confirmChange, accessFailure,
        context: () => ({ identity, generation, ready: !!snapshot, enabled: !!snapshot?.capabilities.manageImages }),
        refreshAudit: loadData });
    const ai = window.XworkAdminAI({ api, notify, confirmChange, accessFailure, context: () => ({ generation, ready: !!snapshot }) });
    const number = value => value == null ? '—' : Number(value).toLocaleString('zh-CN');
    const limit = value => value === null ? '不限' : `${number(value)} 次`;
    const time = value => new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Tokyo', dateStyle: 'short', timeStyle: 'medium', hour12: false }).format(new Date(value));
    const lite = window.XworkAdminLite({ api, notify, confirmChange, accessFailure, node, row, time, context: () => ({ generation, ready: !!snapshot }) });
    const ops = window.XworkOperations({ api, notify, confirmChange, accessFailure, node, context: () => ({ ready: !!snapshot }) });
    function node(tag, text, className) {
        const el = document.createElement(tag);
        if (text !== undefined) el.textContent = text;
        if (className) el.className = className;
        return el;
    }
    function button(label, action, className = 'table-action') {
        const el = node('button', label, className); el.type = 'button'; el.addEventListener('click', action); return el;
    }
    function external(label, url, className = '') {
        const el = node('a', label, className); el.href = url; el.target = '_blank'; el.rel = 'noopener noreferrer'; return el;
    }
    function row(values) {
        const tr = node('tr');
        for (const value of values) { const td = node('td'); td.append(value instanceof Node ? value : node('span', value)); tr.append(td); }
        return tr;
    }
    function empty(tbody, cols, message) { const tr = node('tr'), td = node('td', message, 'empty-cell'); td.colSpan = cols; tr.append(td); tbody.append(tr); }
    function notify(message, error = false) {
        clearTimeout(toastTimer); $('page-message').textContent = message; $('page-message').classList.toggle('error', error); $('page-message').hidden = false;
        if (!error) toastTimer = setTimeout(() => { $('page-message').hidden = true; }, 6000);
    }
    let mailRequest = 0;
    const mailPanel = $('mail-panel'), mailAlert = $('mail-alert');
    function displayUsage(data) {
        const cards = [], warnings = [];
        let critical = false;
        for (const [key, title] of [['daily', '今日'], ['monthly', '本月']]) {
            const { sent, used, limit, resetsAt } = data[key];
            const remaining = limit === null ? null : Math.max(0, limit - used);
            const share = limit === null ? 0 : limit === 0 ? 1 : used / limit;
            const card = node('article');
            const line = node('div', undefined, 'mail-line');
            line.append(node('strong', title + '已发送 ' + number(sent) + ' 封'),
                node('span', remaining === null ? '不限额' : '剩余 ' + number(remaining) + ' 封'));
            card.append(line);
            if (limit !== null) {
                const bar = node('progress');
                bar.max = 1; bar.value = Math.min(1, share);
                bar.setAttribute('aria-label', title + '邮件额度使用率');
                card.append(bar);
            }
            const quota = limit === null ? number(used) : number(used) + ' / ' + number(limit);
            card.append(node('div', '已用额度 ' + quota + ' · ' + time(resetsAt) + ' 重置', 'muted'));
            cards.push(card);
            if (share >= 0.8) {
                card.className = share >= 0.95 ? 'urgent' : 'warning';
                critical ||= share >= 0.95;
                warnings.push(title + '邮件额度' + (remaining ? '仅剩 ' + number(remaining) + ' 封' : '已用完'));
            }
        }
        $('mail-cards').replaceChildren(...cards);
        $('mail-note').textContent = '验证码与邀请邮件共用 Resend 额度，收信也计入用量。时间为日本时间。';
        $('mail-time').textContent = time(data.checkedAt) + ' 更新';
        const message = warnings.length ? warnings.join('，') + '。额度用完后验证码和邀请邮件将暂停发送。' : '';
        mailAlert.classList.toggle('urgent', critical);
        if (mailAlert.textContent !== message) mailAlert.textContent = message;
        mailAlert.hidden = !message;
    }
    async function refreshMail() {
        if (!snapshot) return;
        const request = ++mailRequest;
        $('mail-refresh').disabled = true;
        try {
            const result = await api('mail-usage');
            if (request === mailRequest && snapshot) displayUsage(result);
        } catch (error) {
            if (request !== mailRequest || !snapshot || error.stale) return;
            if ([401, 403].includes(error.status)) return accessFailure(error);
            $('mail-cards').replaceChildren();
            $('mail-time').textContent = '';
            $('mail-note').textContent = '邮件用量暂不可用，请稍后刷新。';
            if (!mailAlert.hidden) mailAlert.textContent = '上次查询时邮件剩余额度不超过 20%，当前用量暂时无法确认。';
        } finally {
            if (request === mailRequest) $('mail-refresh').disabled = false;
        }
    }
    $('mail-refresh').addEventListener('click', refreshMail);
    const refreshVisibleMail = () => { if (!document.hidden && !$('mail-refresh').disabled) refreshMail(); };
    document.addEventListener('visibilitychange', refreshVisibleMail);
    setInterval(refreshVisibleMail, 300000);
    function showGate(title, message, action = '') {
        snapshot = null; dirty = false;
        mailRequest++; mailAlert.hidden = true; mailAlert.textContent = '';
        $('mail-cards').replaceChildren(); $('mail-time').textContent = '';
        $('mail-note').textContent = '正在查询邮件用量…';
        images.reset();
        ai.reset(); lite.reset(); ops.reset();
        $('admin-content').hidden = true; $('access-gate').hidden = false;
        $('gate-title').textContent = title; $('gate-message').textContent = message;
        $('gate-action').hidden = !action; $('gate-action').dataset.action = action;
        $('gate-action').textContent = action === 'login' ? '登录管理员账号' : action === 'account' ? '切换账号' : '重新检查';
        $('refresh').disabled = !window.XworkAuth.isSignedIn() || loading;
        // Remove private rows as soon as identity or authorization changes.
        for (const id of ['user-rows', 'history-rows', 'audit-rows', 'resource-rows']) $(id).replaceChildren();
        for (const id of ['metric-users', 'metric-downloads', 'metric-limit', 'stats-today', 'stats-active', 'stats-day', 'updated-at']) $(id).textContent = '';
        $('user-search').value = ''; $('access-filter').value = 'all';
        $('settings-form').reset(); $('user-form').reset(); $('user-error').textContent = '';
        for (const id of ['user-dialog', 'confirm-dialog']) if ($(id).open) $(id).close('cancel');
        $('page-message').hidden = true;
    }
    function accessFailure(error) {
        if (error.status === 401) showGate('需要重新登录', '登录会话已过期，请重新验证邮箱。', 'account');
        else if (error.status === 403) showGate('当前账号没有管理权限', '请使用已配置的管理员账号登录。', 'account');
        else showGate('暂时无法连接管理后台', error.message, 'retry');
    }
    async function api(path, input) {
        const expected = identity, version = generation;
        const token = await window.XworkAuth.getToken();
        if (expected !== identity || version !== generation) throw Object.assign(new Error('账号已切换'), { stale: true });
        const target = path === 'ops' ? 'https://chat.xyh.com.de/v2/chat/admin/ops' : path === 'lite' ? 'https://chat.xyh.com.de/v2/chat/admin' : `${apiOrigin}/api/admin/${path}`;
        const response = await fetch(target, {
            redirect: 'error',
            method: input === undefined ? 'GET' : 'POST', credentials: 'omit',
            headers: { Authorization: `Bearer ${token}`, ...(input === undefined ? {} : { 'Content-Type': 'application/json' }) },
            ...(input === undefined ? {} : { body: JSON.stringify(input) }), signal: AbortSignal.timeout(path === 'invite' ? 65000 : 30000)
        });
        if (expected !== identity || version !== generation) throw Object.assign(new Error('账号已切换'), { stale: true });
        const result = await response.json().catch(() => ({}));
        if (expected !== identity || version !== generation) throw Object.assign(new Error('账号已切换'), { stale: true });
        if (!response.ok) throw Object.assign(new Error(result.error || (response.status === 404 ? '管理接口尚未部署，请先更新图片后端。' : '请求失败，请稍后重试。')), { status: response.status, code: result.code });
        return result;
    }
    function scrollNavigation() {
        const active = document.querySelector('[data-view][aria-current]'), nav = active?.parentElement;
        if (nav && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = active.offsetLeft - nav.offsetLeft - (nav.clientWidth - active.clientWidth) / 2;
    }
    function view() {
        const id = location.hash.slice(1), current = Object.hasOwn(names, id) ? id : 'overview';
        document.querySelectorAll('[data-panel]').forEach(el => { el.hidden = el.dataset.panel !== current; });
        document.querySelectorAll('[data-view]').forEach(el => { if (el.dataset.view === current) el.setAttribute('aria-current', 'page'); else el.removeAttribute('aria-current'); });
        $('breadcrumb').textContent = names[current]; document.title = `${names[current]} · Xwork 管理后台`;
        mailPanel.hidden = !['overview', 'users'].includes(current);
        if (!mailPanel.hidden) document.querySelector('[data-panel="' + current + '"] .page-heading').after(mailPanel);
        scrollNavigation();
        if (current === 'images') images.open();
        if (current === 'lite' && snapshot) lite.open();
        if (current === 'ai' && snapshot) ai.open();
    }
    function resources() {
        const body = $('resource-rows'); body.replaceChildren();
        const authURL = window.XWORK_AUTH?.url || '', chatURL = window.XWORK_CHAT?.url || '';
        const projectId = (() => { try { return new URL(authURL).hostname.split('.')[0]; } catch { return ''; } })();
        const services = [
            ['Cloudflare Pages', '主站与新版文字聊天', 'tools.xyh.com.de', 'https://tools.xyh.com.de/chat-lite/', '未接入监控', '打开'],
            ['Cloudflare Workers', '图片下载接口', new URL(apiOrigin).hostname, `${apiOrigin}/health`, '管理接口已连接', '检查'],
            ['Cloudflare R2', '旧版聊天图片存储与用量', 'R2 用量控制台', 'https://dash.cloudflare.com/?to=/:account/r2/overview', '未接入监控', '查看用量'],
            ['Supabase', '账号与统一登录', authURL ? new URL(authURL).hostname : '未配置', `https://supabase.com/dashboard/project/${projectId}/auth/users`, '身份已验证', '控制台'],
            ['LibreChat', '旧版 R4S 聊天服务', chatURL ? new URL(chatURL).hostname : '未配置', chatURL, '未接入监控', '打开'],
            ['MongoDB Atlas', '旧版聊天记录', 'LibreChat', 'https://cloud.mongodb.com/', '未接入监控', '控制台'],
            ['OpenAI API', '聊天模型', 'OpenAI', 'https://platform.openai.com/usage', '未接入监控', '控制台'],
        ];
        for (const [name, purpose, address, url, status, action] of services) {
            const state = node('span', status, `state${status === '管理接口已连接' || status === '身份已验证' ? ' good' : ''}`);
            const addressEl = url ? external(address, url, 'resource-address') : node('span', address);
            let control = url ? external(action, url, 'table-action') : node('span', '未配置', 'muted');
            if (name === 'Cloudflare Workers') control = button('检查', async () => {
                const expected = generation; control.disabled = true; state.textContent = '检查中…';
                try {
                    const started = performance.now();
                    const response = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(10000) });
                    const result = await response.json();
                    if (expected !== generation) return;
                    if (!response.ok || result.status !== 'ok') throw new Error();
                    state.textContent = `HTTP 可达 · ${Math.round(performance.now() - started)} ms`; state.className = 'state good';
                } catch { if (expected === generation) { state.textContent = '检查失败'; state.className = 'state off'; } }
                finally { control.disabled = false; }
            });
            body.append(row([name, purpose, addressEl, state, control]));
        }
    }
    function users() {
        if (!snapshot) return;
        const search = $('user-search').value.trim().toLowerCase(), filter = $('access-filter').value;
        const found = snapshot.users.filter(user => user.email.toLowerCase().includes(search) && (filter === 'all' || user.downloadAccess === (filter === 'enabled')));
        $('user-count').textContent = `${found.length} 个账号`;
        const body = $('user-rows'); body.replaceChildren();
        for (const user of found) {
            const email = node('span', user.email);
            if (snapshot.administrators.includes(user.email)) email.append(node('span', ' · 管理员', 'muted'));
            const state = node('span', user.downloadAccess ? '已开通' : '已停用', `state${user.downloadAccess ? ' good' : ''}`);
            const toggle = button(user.downloadAccess ? '停用下载' : '开通下载', () => changePermission(user)); toggle.disabled = saving;
            body.append(row([email, user.id ? '已关联' : '待关联', state, number(user.used), toggle]));
        }
        if (!found.length) empty(body, 5, search || filter !== 'all' ? '没有符合条件的账号。' : '还没有权限记录，可以添加用户邮箱。');
    }
    function history() {
        $('stats-today').textContent = number(snapshot.today.used);
        $('stats-active').textContent = number(snapshot.users.filter(user => user.used > 0).length);
        $('stats-day').textContent = snapshot.today.day;
        const body = $('history-rows'); body.replaceChildren();
        for (const item of [...snapshot.history].reverse()) body.append(row([item.day, number(item.count)]));
        if (!snapshot.history.length) empty(body, 2, '尚无每日记录；后台启用后的下载请求会自动记录。');
    }
    function audit() {
        const body = $('audit-rows'); body.replaceChildren();
        const actions = { 'invite.sent': '邀请邮件已提交', 'access.grant': '开通下载权限', 'access.revoke': '停用下载权限', 'settings.update': '修改每日额度', 'user.create': '创建受邀账号', 'image.delete': '删除聊天图片' };
        for (const item of snapshot.audit) {
            const detail = item.action === 'settings.update' ? `个人：${limit(item.detail.before.userLimit)} → ${limit(item.detail.after.userLimit)}；全站：${limit(item.detail.before.globalLimit)} → ${limit(item.detail.after.globalLimit)}` : item.action.startsWith('image.') ? `${item.detail.filename} · ${item.detail.owner}` : item.detail.email;
            body.append(row([time(item.at), item.actor, actions[item.action] || item.action, detail]));
        }
        if (!snapshot.audit.length) empty(body, 4, '尚无操作记录，后台保存的权限、额度和图片变更会显示在这里。');
    }
    function syncLimits() {
        for (const scope of ['user', 'global']) $(scope + '-limit').disabled = $(scope + '-unlimited').checked || saving;
    }
    function render() {
        $('access-gate').hidden = true; $('admin-content').hidden = false;
        $('admin-account').textContent = snapshot.user.email;
        $('metric-users').textContent = number(snapshot.users.filter(user => user.downloadAccess).length);
        $('metric-downloads').textContent = number(snapshot.today.used);
        $('metric-limit').textContent = limit(snapshot.settings.globalLimit);
        $('updated-at').textContent = `上次更新 ${time(snapshot.checkedAt)}`;
        for (const scope of ['user', 'global']) {
            const value = snapshot.settings[scope + 'Limit'];
            $(scope + '-unlimited').checked = value === null; $(scope + '-limit').value = value ?? (scope === 'user' ? 100 : 1000);
        }
        $('create-user-label').hidden = !snapshot.capabilities.createUsers;
        $('new-user-hint').textContent = snapshot.capabilities.createUsers ? '可同时预建受邀账号。不会发送邀请邮件，用户之后使用邮箱验证码登录。' : '已有账号可直接设置权限。新账号需先在 Supabase 创建，再使用邮箱验证码登录。';
        dirty = false; syncLimits(); resources(); users(); history(); audit(); view();
    }
    async function loadData() {
        if (!identity) { showGate('登录管理后台', '使用管理员邮箱验证码登录，继续管理 Xwork。', 'login'); return; }
        const version = generation; loading = true; $('refresh').disabled = true;
        try {
            const result = await api('overview');
            if (version !== generation) return;
            snapshot = result; render(); ops.refresh(); refreshMail();
        } catch (error) { if (!error.stale && version === generation) accessFailure(error); }
        finally { if (version === generation) { loading = false; $('refresh').disabled = !identity || saving; } }
    }
    function confirmChange(message, label = '确认保存') {
        const dialog = $('confirm-dialog');
        dialog.querySelector('[value="confirm"]').textContent = label;
        $('confirm-message').textContent = message; dialog.returnValue = 'cancel'; dialog.showModal();
        return new Promise(resolve => dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true }));
    }
    function setSaving(value) {
        saving = value; $('settings-save').disabled = value; $('user-submit').disabled = value;
        $('refresh').disabled = value || loading || !identity;
        for (const el of document.querySelectorAll('#settings-form input, #user-form input')) el.disabled = value;
        syncInvitation(); syncLimits(); users();
    }
    async function mutate(path, input, success) {
        if (saving || !snapshot) return false;
        const version = generation; setSaving(true);
        try {
            await api(path, input);
            if (version !== generation) return false;
            if ($('user-dialog').open) $('user-dialog').close();
            await loadData();
            if (snapshot && version === generation) notify(success);
            return true;
        } catch (error) {
            if (error.stale || version !== generation) return false;
            if ([401, 403].includes(error.status)) accessFailure(error);
            else if (error.status === 409 && path === 'settings') { await loadData(); notify(error.message, true); }
            else if ($('user-dialog').open) { $('user-error').textContent = error.message; $('user-error').hidden = false; }
            else notify(error.message || '保存未完成，请检查网络后重试。', true);
            return false;
        } finally { setSaving(false); }
    }
    async function changePermission(user) {
        if (saving || !snapshot) return;
        const version = generation;
        const accepted = await confirmChange(`${user.downloadAccess ? '停用' : '开通'} ${user.email} 的图片下载权限？\n这不会改变账号登录或聊天权限。`);
        if (accepted && version === generation && snapshot) await mutate('permissions', { email: user.email, enabled: !user.downloadAccess }, '下载权限已更新。');
    }
    function syncInvitation() {
        const inviting = !$('invite-fields').hidden;
        $('invite-limit').disabled = saving || !inviting || !$('invite-chat').checked;
        $('user-submit').disabled = saving || (inviting && !snapshot?.capabilities.invite);
        $('user-submit').textContent = inviting ? (saving ? '正在邀请…' : '发送邀请') : '保存权限';
    }
    $('invite-chat').addEventListener('change', syncInvitation);
    function addUser(event) {
        if (!snapshot || saving) return;
        $('user-form').reset(); $('new-access').checked = true; $('user-error').hidden = true;
        const inviting = event.currentTarget.hasAttribute('data-invite');
        $('user-dialog-title').textContent = inviting ? '邀请用户' : '添加用户权限';
        $('user-summary').textContent = inviting ? '新用户将收到主站链接，使用受邀邮箱获取验证码登录。' : '为指定邮箱开通或停用图片下载。';
        $('invite-fields').hidden = !inviting;
        $('create-user-label').hidden = inviting || !snapshot.capabilities.createUsers;
        $('new-user-hint').hidden = inviting;
        if (inviting && !snapshot.capabilities.invite) {
            $('user-error').textContent = '账号创建或域名邮件服务尚未配置，暂时无法发送邀请。';
            $('user-error').hidden = false;
        }
        syncInvitation();
        $('user-dialog').showModal(); $('new-email').focus();
    }
    $('user-form').addEventListener('submit', async event => {
        event.preventDefault(); if (!snapshot || saving) return;
        const email = $('new-email').value.trim().toLowerCase(), enabled = $('new-access').checked;
        $('user-error').hidden = true;
        if (!$('invite-fields').hidden) {
            if (!snapshot.capabilities.invite) return;
            const chat = $('invite-chat').checked;
            const limit = chat && $('invite-limit').value !== '' ? $('invite-limit').valueAsNumber : null;
            return mutate('invite', { email, enabled, chat, limit }, '账号及权限已保存，邀请邮件已提交至 ' + email);
        }
        await mutate($('create-user').checked && snapshot.capabilities.createUsers ? 'users' : 'permissions', { email, enabled }, '用户权限已保存。');
    });
    $('settings-form').addEventListener('submit', async event => {
        event.preventDefault(); if (!snapshot || saving) return;
        const values = {};
        for (const scope of ['user', 'global']) {
            const value = $(scope + '-unlimited').checked ? null : Number($(scope + '-limit').value);
            if (value !== null && (!Number.isSafeInteger(value) || value < 0 || value > 1000000)) { notify('额度需为 0 至 1000000 的整数。', true); return; }
            values[scope + 'Limit'] = value;
        }
        if (values.userLimit === snapshot.settings.userLimit && values.globalLimit === snapshot.settings.globalLimit) { notify('额度没有变化。'); return; }
        const version = generation, settingsVersion = snapshot.settings.version;
        const accepted = await confirmChange(`个人每日额度：${limit(values.userLimit)}\n全站每日额度：${limit(values.globalLimit)}\n${values.userLimit === 0 || values.globalLimit === 0 ? '额度为 0 将暂停对应范围的下载。' : '保存后立即用于新的下载请求。'}今日已用次数会保留。`);
        if (accepted && version === generation && snapshot) await mutate('settings', { ...values, version: settingsVersion }, '每日下载额度已保存。');
    });
    $('settings-form').addEventListener('input', () => { dirty = true; syncLimits(); });
    $('refresh').addEventListener('click', async () => { if (saving || loading) return; if (location.hash === '#lite' && snapshot) { ops.refresh(); await lite.refresh(); return; } if (location.hash === '#ai' && snapshot) { await ai.refresh(); return; } if (dirty && !await confirmChange('刷新将放弃尚未保存的额度设置，是否继续？')) return; await loadData(); });
    $('gate-action').addEventListener('click', () => { if ($('gate-action').dataset.action === 'retry') loadData(); else window.XworkAuth.open(); });
    document.querySelectorAll('[data-add-user], [data-invite]').forEach(el => el.addEventListener('click', addUser));
    document.querySelectorAll('[data-close]').forEach(el => el.addEventListener('click', () => { if (!saving) $(el.dataset.close).close(); }));
    $('user-dialog').addEventListener('cancel', event => { if (saving) event.preventDefault(); });
    $('user-search').addEventListener('input', users); $('access-filter').addEventListener('change', users);
    window.addEventListener('hashchange', view);
    window.addEventListener('resize', scrollNavigation);
    window.addEventListener('beforeunload', event => { if (dirty || images.busy() || ai.busy() || lite.busy()) { event.preventDefault(); event.returnValue = ''; } });
    function authChanged() {
        const user = window.XworkAuth.getUser(), next = user?.id || '';
        if (next === identity && (snapshot || loading)) return;
        generation++; identity = next; loading = false;
        $('admin-account').textContent = user?.email || '';
        showGate(next ? '正在确认管理权限' : '登录管理后台', next ? '正在连接管理接口…' : '使用管理员邮箱验证码登录，继续管理 Xwork。', next ? '' : 'login');
        loadData();
    }
    window.addEventListener('xwork-auth-change', authChanged);
    view(); Promise.resolve(window.XworkAuth.ready).then(authChanged);
})();
