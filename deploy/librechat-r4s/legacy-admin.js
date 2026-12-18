'use strict';
window.XworkAdminAI = ({ api, notify, confirmChange, accessFailure, context }) => {
    const root = document.getElementById('ai-root');
    const modelKey = m => m.provider === 'openAI' ? m.model : `${m.provider}:${m.model}`;
    const catalog = () => draft?.models.catalog || [];
    const emptyModel = () => ({ provider:'openAI', model:'', label:'', description:'' });
    let newModel = emptyModel();
    const features = { chat: '聊天', generate: '生成图片', edit: '修改图片', search: '联网搜索', createAgents: '创建私人 Agent' };
    const kinds = { chat: '聊天提交次数', image: '生图与改图调用次数', search: '搜索工具调用次数' };
    const providers = { openAI: 'OpenAI', anthropic: 'Claude', google: 'Gemini' };
    let snapshot, draft, userDraft, selected = '', tab = 'features', loading = false, saving = false, dirty = false, userDirty = false, epoch = 0;
    const keyNames = { ...providers, image: '专用生图', tavily: 'Tavily 搜索' };
    const unconfirmedKeys = new Set();
    let keys = {}, restores = {};
    const n = v => Number(v || 0).toLocaleString('zh-CN');
    const element = (tag, text, className) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (className) e.className = className; return e; };
    const button = (label, action, className = '') => { const e = element('button', label, className); e.type = 'button'; e.addEventListener('click', action); return e; };
    function note(parent, text) { parent.append(element('p', text, 'notice')); }
    function field(parent, label, value, onChange, { type = 'text', options, min, max, maxLength, hint } = {}) {
        const wrap = element('label', undefined, 'ai-field'); wrap.append(element('span', label));
        const input = element(options ? 'select' : type === 'textarea' ? 'textarea' : 'input');
        if (options) for (const [v, text] of options) { const option = element('option', text); option.value = v; input.append(option); }
        else if (type !== 'textarea') input.type = type;
        if (type === 'checkbox') input.checked = !!value; else input.value = value ?? '';
        if (min !== undefined) input.min = min;
        if (max !== undefined) { if (type === 'textarea') input.maxLength = max; else input.max = max; }
        if (maxLength !== undefined) input.maxLength = maxLength;
        input.disabled = saving; input.setAttribute('aria-label', label);
        if (type === 'password') { input.autocomplete = 'new-password'; input.placeholder = '留空保留现有 Key'; input.maxLength = 512; }
        input.addEventListener(options || type === 'checkbox' ? 'change' : 'input', () => onChange(type === 'checkbox' ? input.checked : type === 'number' ? input.value === '' ? null : Number(input.value) : input.value));
        wrap.append(input); if (hint) wrap.append(element('small', hint, 'muted')); parent.append(wrap); return input;
    }
    function table(parent, headings, rows) {
        const wrap = element('div', undefined, 'table-wrap'), t = element('table'), head = element('tr');
        headings.forEach(h => head.append(element('th', h))); const thead = element('thead'); thead.append(head); t.append(thead);
        const body = element('tbody');
        rows.forEach(values => { const row = element('tr'); values.forEach(v => { const cell = element('td'); cell.append(v instanceof Node ? v : element('span', String(v))); row.append(cell); }); body.append(row); });
        if (!rows.length) { const row = element('tr'), cell = element('td', '暂无记录', 'empty-cell'); cell.colSpan = headings.length; row.append(cell); body.append(row); }
        t.append(body); wrap.append(t); parent.append(wrap);
    }
    const changed = callback => value => { callback(value); dirty = true; };
    async function error(err) {
        if (err.stale) return;
        if ([401, 403].includes(err.status)) accessFailure(err); else notify(err.message || 'AI 管理请求未完成，请刷新核对。', true);
    }
    function reset() {
        epoch++; snapshot = null; draft = null; userDraft = null; selected = ''; loading = false; saving = false; dirty = userDirty = false;
        keys = {}; restores = {}; newModel = emptyModel(); unconfirmedKeys.clear(); root.replaceChildren();
    }
    async function load(force = false) {
        if (!context().ready || loading || snapshot && !force) return;
        if (force && (dirty || userDirty) && !await confirmChange('刷新将放弃尚未保存的 AI 设置，是否继续？')) return;
        const expected = epoch, identity = context().generation; loading = true;
        root.replaceChildren(element('p', '正在连接 AI 管理服务…', 'muted'));
        try {
            const result = await api('ai');
            if (expected !== epoch || identity !== context().generation) return;
            snapshot = result; draft = structuredClone(result.settings); dirty = userDirty = false; keys = {}; restores = {}; newModel = emptyModel();
            if (!result.users.some(u => u.id === selected)) selected = result.users[0]?.id || '';
            userDraft = structuredClone(result.users.find(u => u.id === selected)?.policy || null); render();
        } catch (err) {
            if (expected !== epoch || err.stale) return;
            root.replaceChildren(element('p', err.message || 'AI 管理服务未连接', 'notice'));
            root.append(element('p', '现有下载和图片管理仍可使用。AI 管理需要先更新 R4S 配套服务。', 'muted'), button('重新连接', () => load(true)));
            if ([401, 403].includes(err.status)) accessFailure(err);
        } finally { if (expected === epoch) loading = false; }
    }
    async function save() {
        if (saving || !snapshot) return;
        const missingKeys = [...unconfirmedKeys].filter(key => !keys[key]?.trim() && !restores[key]);
        if (missingKeys.length) {
            tab = 'models'; render();
            notify('请重新填写待确认的 Key、重新选择恢复设备配置，或选择结束此次更换。', true);
            return;
        }
        if (newModel.model.trim() || newModel.label.trim() || newModel.description.trim()) { notify('请先点击“新增模型”，或清空尚未添加的模型信息。', true); return; }
        if (new Set(draft.models.order).size !== draft.models.order.length) { notify('模型顺序不能重复。', true); return; }
        if (!draft.models.enabled.includes(draft.models.default)) { notify('默认模型必须处于开放状态。', true); return; }
        if (Object.keys(restores).some(k => restores[k] && keys[k])) { notify('同一服务商请只选择替换 Key 或恢复设备配置其中一种。', true); return; }
        if ([...root.querySelectorAll('input')].some(input => !input.reportValidity())) return;
        const expected = epoch;
        if (!await confirmChange('保存 AI 设置并应用到新请求？进行中的回复不会被取消，今日已用次数会保留。')) return;
        if (expected !== epoch || !snapshot) return;
        const entered = Object.fromEntries(Object.entries(keys).filter(([, v]) => v));
        for (const k of Object.keys(restores)) if (restores[k]) entered[k] = null;
        const attemptedKeys = Object.keys(entered);
        keys = {}; restores = {};
        saving = true; render();
        try {
            await api('ai/settings', { version: snapshot.version, settings: draft, keys: entered });
            if (expected !== epoch) return;
            attemptedKeys.forEach(key => unconfirmedKeys.delete(key));
            keys = {}; restores = {}; dirty = false; saving = false; await load(true); notify('AI 设置已保存并应用。');
        } catch (err) { if (expected === epoch) {
            attemptedKeys.forEach(key => unconfirmedKeys.add(key));
            keys = {}; restores = {}; saving = false;
            if (err.code === 'AI_SETTINGS_CONFLICT') { dirty = false; await load(true); }
            else if (err.status === 503) {
                try { const latest = await api('ai'); if (expected === epoch && latest.version > snapshot.version) { snapshot = latest; draft = structuredClone(latest.settings); dirty = false; } } catch {}
            }
            if (expected === epoch) await error(err);
        } }
        finally { if (expected === epoch) { saving = false; render(); } }
    }
    async function savePolicy() {
        const user = snapshot.users.find(u => u.id === selected), expected = epoch;
        if (!user || saving || !await confirmChange(`更新 ${user.email} 的 AI 权限和每日额度？今日已用次数会保留。`)) return;
        if (expected !== epoch || !snapshot) return;
        saving = true; render();
        try { await api('ai/policy', { id: selected, version: user.policyVersion || 0, policy: userDraft }); if (expected === epoch) {
            userDirty = false; saving = false;
            if (dirty) { const latest = await api('ai'); if (expected !== epoch) return; snapshot.users = latest.users; userDraft = structuredClone(snapshot.users.find(u => u.id === selected)?.policy || null); }
            else await load(true);
            notify('账号 AI 策略已保存。');
        } }
        catch (err) { if (expected === epoch) await error(err); }
        finally { if (expected === epoch) { saving = false; render(); } }
    }
    function renderFeatures(p) {
        note(p, '全站关闭后，单个账号不能重新开启。保存后由服务端校验，适用于默认聊天和私人 Agent。');
        const grid = element('div', undefined, 'ai-grid'); p.append(grid);
        for (const [key, label] of Object.entries(features)) field(grid, `全站允许${label}`, draft.features[key], changed(v => draft.features[key] = v), { type: 'checkbox' });
        p.append(element('h2', '账号权限与个人额度'));
        if (!snapshot.users.length) { note(p, '暂无聊天账号。用户首次进入聊天后会显示在这里。'); return; }
        field(p, '选择聊天账号', selected, async id => {
            if (userDirty && !await confirmChange('切换账号会放弃此账号尚未保存的策略，是否继续？')) { render(); return; }
            selected = id; userDraft = structuredClone(snapshot.users.find(u => u.id === id).policy); userDirty = false; render();
        }, { options: snapshot.users.map(u => [u.id, u.email || u.id]) });
        const perUser = element('div', undefined, 'ai-grid'); p.append(perUser);
        for (const [key, label] of Object.entries(features)) field(perUser, label, userDraft.features[key] === null ? 'inherit' : String(userDraft.features[key]), v => { userDraft.features[key] = v === 'inherit' ? null : v === 'true'; userDirty = true; },
            { options: [['inherit', '继承全站设置'], ['true', '允许（全站也需开启）'], ['false', '禁用']] });
        for (const [kind, label] of Object.entries(kinds)) {
            field(perUser, `${label}：额度方式`, userDraft.limits[kind] === 'inherit' ? 'inherit' : userDraft.limits[kind] === null ? 'unlimited' : 'custom', v => { userDraft.limits[kind] = v === 'inherit' ? 'inherit' : v === 'unlimited' ? null : 0; userDirty = true; render(); },
                { options: [['inherit', '继承默认个人额度'], ['unlimited', '个人不限（仍受全站额度约束）'], ['custom', '指定每日次数']] });
            if (typeof userDraft.limits[kind] === 'number') field(perUser, `${label}：账号每日上限`, userDraft.limits[kind], v => { userDraft.limits[kind] = v; userDirty = true; }, { type: 'number', min: 0, max: 1000000 });
        }
        p.append(button('保存此账号策略', savePolicy, 'primary'));
    }
    async function removeModel(key) {
        const entries = catalog(), entry = entries.find(m => modelKey(m) === key), expected = epoch;
        if (!entry || entries.length <= 1) { notify('至少保留一个聊天模型。', true); return; }
        const replacement = draft.models.order.find(k => k !== key && draft.models.enabled.includes(k) &&
            draft.models.providers.includes(entries.find(m => modelKey(m) === k)?.provider) && snapshot.keyStatus[entries.find(m => modelKey(m) === k)?.provider]?.configured);
        if (draft.models.default === key && !replacement) { notify('请先开放另一个可用模型，再删除当前默认模型。', true); return; }
        const text = `从聊天列表删除 ${entry.label}？历史对话会保留，新的调用将停用。${draft.models.default === key ? `默认模型将改为 ${entries.find(m => modelKey(m) === replacement).label}。` : ''}保存后生效。`;
        if (!await confirmChange(text) || expected !== epoch || !snapshot) return;
        draft.models.catalog = entries.filter(m => modelKey(m) !== key);
        draft.models.order = draft.models.order.filter(k => k !== key); draft.models.enabled = draft.models.enabled.filter(k => k !== key);
        if (draft.models.default === key) draft.models.default = replacement;
        dirty = true; render();
    }
    function addModel() {
        const entry = Object.fromEntries(Object.entries(newModel).map(([k,v]) => [k, v.trim()]));
        if (!/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,119}$/.test(entry.model) || entry.model.startsWith('sk-') || entry.model.includes('://')) { notify('请填写有效的服务商模型 ID，不要填写 Key 或网址。', true); return; }
        if (!entry.label || entry.label.length > 80 || entry.description.length > 300) { notify('请填写显示名称（最多 80 字），说明最多 300 字。', true); return; }
        const key = modelKey(entry);
        if (catalog().some(m => modelKey(m) === key)) { notify('同一服务商的模型 ID 已存在。', true); return; }
        if (catalog().length >= 40) { notify('最多管理 40 个聊天模型。', true); return; }
        draft.models.catalog.push(entry); draft.models.order.push(key);
        if (draft.models.providers.includes(entry.provider) && snapshot.keyStatus[entry.provider]?.configured) draft.models.enabled.push(key);
        newModel = emptyModel(); dirty = true; render(); notify('模型已加入草稿，保存后对用户生效。');
    }
    function renderModels(p) {
        const entries = catalog();
        if (!snapshot.capabilities?.modelCatalog || !entries.length) {
            note(p, '聊天模型管理需要先更新 R4S 配套服务。其他 AI 设置仍可使用。');
            field(p, '默认模型', draft.models.default, changed(v => draft.models.default = v), { options: draft.models.order.map(m => [m,m]) });
        } else {
            note(p, '新增时填写服务商实际提供的模型 ID，可设置显示名称、排序和默认模型。模型需支持聊天与工具调用；填写 ID 不代表 API 项目已有权限。删除会从可选列表停用，历史对话保留。');
            field(p, '默认模型', draft.models.default, value => {
                const entry = entries.find(m => modelKey(m) === value);
                if (!snapshot.keyStatus[entry.provider]?.configured) { notify('请先保存此服务商 Key，再设为默认。',true); render(); return; }
                draft.models.default = value; draft.models.providers = [...new Set([...draft.models.providers,entry.provider])]; dirty = true; render();
            }, {
                options: draft.models.order.filter(key => draft.models.enabled.includes(key)).map(key => [key, entries.find(m => modelKey(m) === key).label]) });
            const list = element('div', undefined, 'ai-model-list'); p.append(list);
            draft.models.order.forEach((key, index) => {
                const entry = entries.find(m => modelKey(m) === key), row = element('section', undefined, 'ai-model-row'); list.append(row);
                row.append(element('h3', `${entry.label}${draft.models.default === key ? ' · 默认' : ''}`), element('p', `${providers[entry.provider]} · ${entry.model}`, 'muted ai-model-id'));
                const grid = element('div', undefined, 'ai-grid'); row.append(grid);
                field(grid, `显示名称：${key}`, entry.label, changed(v => entry.label = v), { maxLength:80 });
                field(grid, `模型说明：${key}`, entry.description, changed(v => entry.description = v), { maxLength:300 });
                field(grid, `开放模型：${key}`, draft.models.enabled.includes(key), value => {
                    if (!value && draft.models.default === key) { notify('请先选择其他默认模型，再停用此模型。', true); render(); return; }
                    draft.models.enabled = value ? [...new Set([...draft.models.enabled,key])] : draft.models.enabled.filter(k => k !== key); dirty = true; render();
                }, { type:'checkbox' });
                if (!snapshot.keyStatus[entry.provider]?.configured) row.append(element('p', '尚未配置此服务商 Key，用户暂时看不到该模型。', 'muted'));
                const actions = element('div', undefined, 'ai-model-actions'); row.append(actions);
                const move = direction => { const next = index + direction; [draft.models.order[index], draft.models.order[next]] = [draft.models.order[next], draft.models.order[index]]; dirty = true; render(); };
                const up = button('上移', () => move(-1)); up.disabled = index === 0; up.setAttribute('aria-label', `上移 ${entry.label}`);
                const down = button('下移', () => move(1)); down.disabled = index === entries.length - 1; down.setAttribute('aria-label', `下移 ${entry.label}`);
                const prefer = button('设为默认', () => {
                    if (!snapshot.keyStatus[entry.provider]?.configured) { notify('请先保存此服务商 Key，再设为默认。',true); return; }
                    draft.models.default = key; draft.models.enabled = [...new Set([...draft.models.enabled,key])];
                    draft.models.providers = [...new Set([...draft.models.providers,entry.provider])]; dirty = true; render();
                }); prefer.disabled = draft.models.default === key; prefer.setAttribute('aria-label', `默认使用 ${entry.label}`);
                const remove = button('删除', () => removeModel(key)); remove.setAttribute('aria-label', `删除 ${entry.label}`);
                actions.append(up,down,prefer,remove);
            });
            p.append(element('h2', '新增聊天模型'));
            const add = element('div', undefined, 'ai-grid'); p.append(add);
            field(add, '新模型服务商', newModel.provider, v => newModel.provider = v, { options:Object.entries(providers) });
            field(add, '新模型 ID', newModel.model, v => {newModel.model = v; dirty = true;}, { maxLength:120, hint:'填写服务商接口中的完整模型 ID，例如 gpt-6.2-sol。' });
            field(add, '新模型显示名称', newModel.label, v => {newModel.label = v; dirty = true;}, { maxLength:80 });
            field(add, '新模型说明', newModel.description, v => {newModel.description = v; dirty = true;}, { maxLength:300 });
            const addButton = button('新增模型',addModel); addButton.disabled = entries.length >= 40; p.append(addButton);
        }
        const grid = element('div', undefined, 'ai-grid'); p.append(element('h2','服务商开放范围'),grid);
        for (const [provider, name] of Object.entries(providers)) {
            const input = field(grid, `开放 ${name}`, draft.models.providers.includes(provider), value => {
                if (!value && entries.find(m => modelKey(m) === draft.models.default)?.provider === provider) { notify('请先选择其他服务商的默认模型。',true); render(); return; }
                draft.models.providers = value ? [...new Set([...draft.models.providers,provider])] : draft.models.providers.filter(p => p !== provider); dirty = true;
            }, { type:'checkbox' });
            if (provider === 'openAI') input.disabled = true;
        }
        p.append(element('h2', '服务商 Key'));
        note(p, 'Key 加密保存在服务端。留空保留现有值；勾选“恢复设备配置”会清除后台覆盖。请先保存再测试连接，连接成功不代表所有模型或生图接口均有权限。');
        for (const [key, name] of Object.entries(keyNames)) {
            const box = element('div', undefined, 'ai-key-row'), status = snapshot.keyStatus[key]; p.append(box);
            field(box, `${name} Key · ${status.configured ? status.source === 'main' ? '复用 OpenAI' : '已配置' : '未配置'}`, keys[key] || '', v => { keys[key] = v; dirty = true; }, { type: 'password' });
            field(box, `${name}：恢复设备配置`, !!restores[key], v => { restores[key] = v; dirty = true; }, { type: 'checkbox' });
            box.append(button('测试连接', async () => {
                const expected = epoch;
                if (key === 'tavily' && !await confirmChange('测试将发起一次 Tavily 搜索，可能消耗服务商搜索额度，是否继续？')) return;
                try { const result = await api('ai/test', { key }); if (expected === epoch) notify(result.ok ? `${name} 连接校验通过。` : `${name} 连接校验未通过（${result.status || '网络错误'}）。`, !result.ok); } catch (err) { if (expected === epoch) await error(err); }
            }));
            box.lastElementChild.setAttribute('aria-label', `${name} 测试连接`);
        }
    }
    function renderLimits(p) {
        note(p, '按日本时间每日 00:00 重置。留空表示不限，0 表示暂停。个人与全站额度同时校验；已接受的聊天提交（含失败或重试）计次，图片与搜索按工具调用计次。每次图片调用仅生成一张。');
        const grid = element('div', undefined, 'ai-grid'); p.append(grid);
        for (const scope of ['user', 'global']) for (const [kind, label] of Object.entries(kinds)) field(grid, `${scope === 'user' ? '默认个人' : '全站'}每日${label}`, draft.limits[scope][kind], changed(v => draft.limits[scope][kind] = v), { type: 'number', min: 0, max: 1000000 });
    }
    function renderImage(p) {
        note(p, '默认质量、尺寸会用于工具未指定或选择自动的请求。聊天中明确提出的尺寸与质量可以覆盖默认值；每日调用上限仍由服务端执行。');
        const grid = element('div', undefined, 'ai-grid'); p.append(grid);
        field(grid, '生图模型', draft.image.model, changed(v => draft.image.model = v));
        field(grid, '默认图片质量', draft.image.quality, changed(v => draft.image.quality = v), { options: [['auto','自动'],['low','低'],['medium','中'],['high','高']] });
        field(grid, '默认图片尺寸', draft.image.size, changed(v => draft.image.size = v), { options: [['auto','自动'],['1024x1024','正方形 1024×1024'],['1536x1024','横图 1536×1024'],['1024x1536','竖图 1024×1536']] });
    }
    function renderSearch(p) {
        const grid = element('div', undefined, 'ai-grid'); p.append(grid);
        if (snapshot.capabilities?.searchDefault) {
            field(grid, '新对话默认开启联网搜索', draft.search.defaultEnabled, changed(v => draft.search.defaultEnabled = v), { type: 'checkbox' });
        }
        field(grid, '搜索服务商', draft.search.provider, changed(v => draft.search.provider = v), { options: [['keenable','Keenable · 免 Key'], ['tavily','Tavily · 需要 Key']] });
        field(grid, '每次最多搜索结果数', draft.search.maxResults, changed(v => draft.search.maxResults = v), { type:'number', min:1, max:10 });
        field(grid, '搜索与网页提取超时（毫秒）', draft.search.timeoutMs, changed(v => draft.search.timeoutMs = v), { type:'number', min:3000, max:30000 });
        note(p, '选择 Tavily 后，搜索与网页提取一起切换。Tavily Key 在“模型与 Key”中填写。');
    }
    function renderAgent(p) {
        field(p, '默认通用助手指令', draft.agent.instructions, changed(v => draft.agent.instructions = v), { type:'textarea', max:8000, hint:'留空恢复部署默认指令，只影响后台管理的通用助手，不修改用户私人 Agent。' });
        const grid = element('div', undefined, 'ai-grid'); p.append(grid);
        field(grid, '自动生成聊天标题', draft.interface.autoTitle, changed(v => draft.interface.autoTitle = v), { type:'checkbox' });
        field(grid, '标题生成模型', draft.interface.titleModel, changed(v => draft.interface.titleModel = v), { maxLength:120, hint:'使用 OpenAI Key，独立于聊天列表；移除聊天模型不会删除标题模型。' });
        field(grid, '开放收藏与标签', draft.interface.bookmarks, changed(v => draft.interface.bookmarks = v), { type:'checkbox' });
    }
    function renderUsage(p) {
        note(p, '工具次数从 AI 管理服务启用后记录，不补造历史数据。Token 来自 LibreChat 原生记录，可能包含标题等请求；这里显示用量，不是服务商账单。请求结束不等于模型内容正确，失败项不保存对话内容。');
        const metrics = element('dl', undefined, 'metrics'); p.append(metrics);
        for (const [kind,label] of Object.entries(kinds)) { const box=element('div');box.append(element('dt',`今日${label}`),element('dd',n(snapshot.totals[kind])));metrics.append(box); }
        table(p, ['账号','聊天提交','图片调用','搜索调用','输入 Token','输出 Token'], snapshot.users.map(u => [u.email,n(u.used.chat),n(u.used.image),n(u.used.search),u.tokens?n(u.tokens.input):'—',u.tokens?n(u.tokens.output):'—']));
        p.append(element('h2','今日模型用量'));
        table(p,['账号','模型','输入 Token','输出 Token'],(snapshot.modelUsage||[]).map(m=>[m.email,m.model,n(m.input),n(m.output)]));
        p.append(element('h2','最近 30 天'));
        table(p,['日期 · 日本时间','聊天提交','图片调用','搜索调用'],snapshot.history.map(h=>[h._id,n(h.totals.chat),n(h.totals.image),n(h.totals.search)]));
        p.append(element('h2','最近调用'));
        const time = t => new Date(t).toLocaleString('zh-CN',{timeZone:'Asia/Tokyo',hour12:false});
        table(p,['时间 · 日本时间','账号','类型','状态'],snapshot.recent.map(e=>[time(e.at),e.email,features[e.feature]||e.kind,({started:'处理中／中断未回报',completed:'请求结束',failed:'失败'})[e.status]||e.status]));
        p.append(element('h2','AI 设置操作记录'));
        table(p,['时间','操作人','变更'],snapshot.audit.map(e=>[time(e.at),e.actor,e.action==='policy.update'?`账号策略：${e.email}`:e.action==='settings.reapply'?'重新应用设置':`设置：${(e.fields||[]).join('、')}${e.keyFields?.length?'；更新 Key 配置':''}`]));
    }
    function render() {
        if (!snapshot || !context().ready) return;
        root.replaceChildren();
        const toolbar = element('div', undefined, 'ai-toolbar'); root.append(toolbar);
        toolbar.append(element('span',`数据日期 ${snapshot.day} · 日本时间`,'muted'),button('刷新 AI 数据',()=>load(true)));
        if (unconfirmedKeys.size) {
            const warning = element('div', undefined, 'notice');
            warning.setAttribute('role', 'status');
            note(warning, '上次 Key 更新尚未确认。请在「模型与 Key」重新填写或重新选择恢复设备配置。结束更换会保留服务器当前值。');
            for (const key of unconfirmedKeys) {
                warning.append(button('结束此次更换（' + keyNames[key] + '）', () => {
                    unconfirmedKeys.delete(key); delete keys[key]; delete restores[key]; render();
                }));
            }
            root.append(warning);
        }
        if (snapshot.version !== snapshot.appliedVersion) {
            note(root,'设置已保存，但应用尚未完成。新的 AI 调用已暂停，请重新应用或检查服务。');
            root.append(button('重新应用',async()=>{ try { await api('ai/reapply',{}); await load(true); } catch(err){await error(err);} }));
        }
        const labels = { features:'权限', models:'模型与 Key', limits:'AI 额度', image:'生图与改图', search:'联网搜索', agent:'Agent 与界面', usage:'用量统计' };
        const nav=element('div',undefined,'ai-tabs');nav.setAttribute('aria-label','AI 管理分类');root.append(nav);
        for(const [id,label] of Object.entries(labels)){const b=button(label,()=>{tab=id;render();});b.setAttribute('aria-pressed',String(tab===id));nav.append(b);}
        const panel=element('form',undefined,'ai-panel');panel.addEventListener('submit',event=>{event.preventDefault();save();});root.append(panel);
        ({features:renderFeatures,models:renderModels,limits:renderLimits,image:renderImage,search:renderSearch,agent:renderAgent,usage:renderUsage})[tab](panel);
        if(tab!=='usage') { const actions=element('div',undefined,'ai-save'); const saveButton=button(saving?'正在保存…':'保存全站 AI 设置',save,'primary');saveButton.disabled=saving||snapshot.version!==snapshot.appliedVersion;actions.append(saveButton,element('span',dirty?'有尚未保存的全站设置':'保存后用于新的请求','muted'));root.append(actions); }
        root.querySelectorAll('button').forEach(b=>{if(saving)b.disabled=true;});
    }
    return { open:load, refresh:()=>load(true), reset, busy:()=>dirty||userDirty||saving||unconfirmedKeys.size>0 };
};
