(() => {
    'use strict';
    const $ = id => document.getElementById(id);
    const bytes = value => value < 1048576 ? `${(value / 1024).toFixed(1)} KB` : `${(value / 1048576).toFixed(1)} MB`;
    const date = value => value ? new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Tokyo', hour12: false }) : '时间未知';
    function el(tag, text, className) {
        const result = document.createElement(tag);
        if (text !== undefined) result.textContent = text;
        if (className) result.className = className;
        return result;
    }
    function imageURL(value) {
        const url = new URL(value);
        if (url.protocol !== 'https:' || url.username || url.password) throw new Error('图片地址无效，请刷新后重试。');
        return url.href;
    }
    window.XworkAdminImages = ({ api, context, notify, confirmChange, accessFailure, refreshAudit }) => {
        let items = [], cursor = '', search = '', loaded = false, loading = false, working = false;
        let requestId = 0, previewId = 0, selected = null;
        const current = version => context().ready && context().generation === version;
        function failure(error, version) {
            if (error.stale || !current(version)) return;
            if ([401, 403].includes(error.status)) accessFailure(error);
            else notify(error.message || '图片操作未完成，请稍后重试。', true);
        }
        function controls() {
            const enabled = context().ready && context().enabled;
            $('image-search-submit').disabled = !enabled || working;
            $('image-reload').disabled = !enabled || loading || working;
            $('image-more').disabled = loading || working;
            for (const control of $('image-grid').querySelectorAll('[data-delete-image]')) control.disabled = working;
        }
        const retention = $('retention-days'), custom = $('retention-custom');
        let retentionLoaded = false;
        function showRetention(value) {
            retentionLoaded = true;
            const days = value.days == null ? '' : String(value.days);
            retention.value = ['', '30', '90'].includes(days) ? days : 'custom';
            custom.value = retention.value === 'custom' ? days : '';
            $('retention-custom-label').hidden = retention.value !== 'custom';
            retention.disabled = $('retention-save').disabled = !value.ready;
            $('retention-status').textContent = value.ready
                ? '期限从上传日算起。只清理启用后上传且云盘副本已校验的图片。'
                : '默认永久保留，等待备份和恢复验证。历史图片仅备份，临时聊天沿用 30 天规则。';
        }
        retention.addEventListener('change', () => {
            $('retention-custom-label').hidden = retention.value !== 'custom';
            custom.required = retention.value === 'custom';
        });
        async function loadRetention() {
            const version = context().generation;
            try {
                const value = await api('images/retention');
                if (current(version)) showRetention(value);
            } catch (error) { if (current(version)) $('retention-status').textContent = error.message; }
        }
        $('retention-form').addEventListener('submit', async event => {
            event.preventDefault();
            if (retention.disabled || !retentionLoaded || !context().ready) return;
            const version = context().generation;
            const days = retention.value === '' ? null : Number(retention.value === 'custom' ? custom.value : retention.value);
            if (days !== null && !await confirmChange('按上传日期清理启用后新增且已完成备份校验的到期图片？', '保存期限')) return;
            if (!current(version)) return;
            retention.disabled = $('retention-save').disabled = true;
            try {
                const result = await api('images/retention-policy', { days });
                if (current(version)) { showRetention(result); notify('保留期限已保存。'); }
            } catch (error) { failure(error, version); if (current(version)) loadRetention(); }
        });
        function render() {
            $('image-grid').replaceChildren();
            for (const item of items) {
                const card = el('article', undefined, 'image-card');
                const thumb = el('button', undefined, 'image-thumb'); thumb.type = 'button'; thumb.setAttribute('aria-label', `查看 ${item.filename}`);
                const placeholder = el('span', '点击查看图片', 'muted');
                const img = el('img'); img.alt = item.filename; img.loading = 'lazy'; img.decoding = 'async'; img.referrerPolicy = 'no-referrer';
                img.addEventListener('error', () => { img.hidden = true; placeholder.hidden = false; });
                img.addEventListener('load', () => { placeholder.hidden = true; });
                try { img.src = imageURL(item.url); } catch { img.hidden = true; }
                thumb.append(placeholder, img); thumb.addEventListener('click', () => preview(item));
                const info = el('div', undefined, 'image-info'), title = el('h2', item.filename); title.title = item.filename;
                info.append(title, el('p', item.owner || '账号已删除', 'image-owner'), el('p', `${bytes(item.bytes)}${item.width && item.height ? ` · ${item.width} × ${item.height}` : ''}`, 'muted'), el('p', date(item.createdAt), 'muted'));
                if (item.deletionPending) info.append(el('p', '删除尚未完成，请重试。', 'error'));
                const actions = el('div', undefined, 'image-card-actions');
                const open = el('button', '查看', 'table-action'); open.type = 'button'; open.addEventListener('click', () => preview(item));
                const remove = el('button', item.deletionPending ? '重试删除' : '删除', 'table-action danger'); remove.type = 'button'; remove.dataset.deleteImage = item.id;
                remove.addEventListener('click', () => removeImage(item)); actions.append(open, remove); info.append(actions); card.append(thumb, info); $('image-grid').append(card);
            }
            $('image-count').textContent = loaded ? `已显示 ${items.length} 张${cursor ? '，可继续加载' : ''}` : '';
            $('image-more').hidden = !cursor; controls();
        }
        async function load(more = false) {
            if (!context().ready || !context().enabled || working) return;
            const version = context().generation, request = ++requestId;
            loading = true; $('image-status').hidden = false; $('image-status').className = 'image-status'; $('image-status').textContent = '正在加载图片…'; controls();
            if (!more) { items = []; cursor = ''; loaded = false; render(); }
            try {
                const query = new URLSearchParams({ search, ...(more && cursor ? { cursor } : {}) });
                const result = await api(`images?${query}`);
                if (request !== requestId || !current(version)) return;
                items = [...new Map([...(more ? items : []), ...result.items].map(item => [item.id, item])).values()];
                cursor = result.nextCursor || ''; loaded = true;
                $('image-status').textContent = items.length ? '' : search ? '没有符合条件的图片，请调整搜索内容。' : '暂无可管理的聊天图片。';
                $('image-status').hidden = !!items.length; render();
            } catch (error) {
                if (request !== requestId || !current(version) || error.stale) return;
                $('image-status').textContent = error.message || '图片加载失败，请点击“刷新图片”重试。'; $('image-status').className = 'image-status error';
                if ([401, 403].includes(error.status)) accessFailure(error);
            } finally { if (request === requestId && current(version)) { loading = false; controls(); } }
        }
        async function preview(item) {
            selected = item; $('image-preview-title').textContent = item.filename;
            $('image-preview-meta').textContent = `${item.owner || '账号已删除'} · ${bytes(item.bytes)} · ${date(item.createdAt)}（日本时间）`;
            if (!$('image-preview-dialog').open) $('image-preview-dialog').showModal();
            const request = ++previewId, version = context().generation;
            $('image-preview').hidden = true; $('image-preview').removeAttribute('src');
            $('image-preview-status').textContent = '正在加载原图…'; $('image-preview-retry').disabled = true;
            try {
                const result = await api(`images/preview?id=${encodeURIComponent(item.id)}`);
                if (request !== previewId || !current(version) || !$('image-preview-dialog').open) return;
                $('image-preview').alt = item.filename; $('image-preview').referrerPolicy = 'no-referrer'; $('image-preview').src = imageURL(result.url);
            } catch (error) {
                if (request !== previewId || !current(version) || error.stale) return;
                $('image-preview-status').textContent = error.message || '预览失败，请重新加载。'; failure(error, version);
            } finally { if (request === previewId && current(version)) $('image-preview-retry').disabled = false; }
        }
        $('image-preview').addEventListener('load', () => { $('image-preview').hidden = false; $('image-preview-status').textContent = ''; });
        $('image-preview').addEventListener('error', () => { if ($('image-preview').hasAttribute('src')) { $('image-preview').hidden = true; $('image-preview-status').textContent = '图片无法读取或链接已过期，请重新加载。'; } });
        $('image-preview-dialog').addEventListener('close', () => { previewId++; selected = null; $('image-preview').removeAttribute('src'); $('image-preview').hidden = true; });
        $('image-preview-retry').addEventListener('click', () => { if (selected) preview(selected); });
        async function removeImage(item) {
            if (working || !context().ready) return;
            const version = context().generation;
            const accepted = await confirmChange(`永久删除“${item.filename}”？\n所属账号：${item.owner || '账号已删除'}\n图片及聊天附件引用会被移除，聊天文字保留。此操作无法撤销。`, '永久删除');
            if (!accepted || !current(version) || working) return;
            working = true; controls();
            try {
                const result = await api('images/delete', { id: item.id });
                if (!current(version)) return;
                items = items.filter(image => image.id !== item.id); render();
                notify(result.auditWarning ? '图片已删除，操作记录暂未同步。' : '图片已删除。', !!result.auditWarning);
                await refreshAudit();
            } catch (error) { failure(error, version); loaded = false; }
            finally { if (current(version)) { working = false; controls(); if (!loaded) load(); } }
        }
        $('image-search-form').addEventListener('submit', event => { event.preventDefault(); if (!working) { search = $('image-search').value.trim(); load(); } });
        $('image-reload').addEventListener('click', () => { load(); loadRetention(); }); $('image-more').addEventListener('click', () => { if (!loading && cursor) load(true); });
        return {
            busy: () => working,
            open() {
                if (!context().ready) return;
                controls();
                if (!context().enabled) { $('image-status').hidden = false; $('image-status').textContent = '图片管理服务尚未连接，请先完成聊天图片管理服务配置。'; return; }
                if (!retentionLoaded) loadRetention();
                if (!loaded && !loading && !working) load();
            },
            reset() {
                retentionLoaded = false; retention.value = ''; custom.value = ''; custom.required = false;
                retention.disabled = $('retention-save').disabled = $('retention-custom-label').hidden = true;
                $('retention-status').textContent = '';
                requestId++; previewId++; items = []; cursor = ''; search = ''; loaded = false; loading = false; working = false; selected = null;
                $('image-grid').replaceChildren(); $('image-count').textContent = ''; $('image-search-form').reset();
                $('image-preview').removeAttribute('src'); $('image-preview').hidden = true; $('image-preview-title').textContent = '图片预览'; $('image-preview-meta').textContent = ''; $('image-preview-status').textContent = ''; $('image-status').textContent = ''; $('image-more').hidden = true;
                if ($('image-preview-dialog').open) $('image-preview-dialog').close();
                controls();
            }
        };
    };
})();
