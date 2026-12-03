(() => {
    'use strict';
    const $ = id => document.getElementById(id);
    const section = $('image-downloader'), dialog = $('image-source-dialog');
    const initialSource = $('image-source').textContent;
    const hasAccess = () => window.XworkAuth?.canDownload?.() === true;
    let items = [], busy = false, cancelled = false, activeRequest, sourceVersion = 0, dragDepth = 0;
    let downloadUrl = '', downloadFile, failedItems = [], pendingDownloads = [], resumeDownloads = null;
    const MAX_IMAGES = 1000, MAX_FILE_BYTES = 25 * 1024 * 1024;
    const say = (message, error = false) => {
        $('image-status').textContent = message;
        $('image-status').classList.toggle('error', error);
    };
    function update() {
        const count = items.filter(item => item.checkbox.checked).length;
        $('image-count').textContent = `共 ${items.length} 张${count ? ` · 已选 ${count} 张` : ''}`;
        $('image-select-all').checked = items.length > 0 && count === items.length;
        $('image-select-all').indeterminate = count > 0 && count < items.length;
        $('image-select-all').disabled = busy || !items.length;
        $('image-download').textContent = `下载所选（${count}）`;
        $('image-retry').textContent = `重试未完成（${failedItems.length}）`;
        $('image-download').disabled = busy || !count;
        $('image-replace').disabled = busy;
        $('image-cancel').hidden = !busy;
        $('image-cancel').disabled = cancelled;
        $('image-empty').hidden = !!items.length;
        $('image-retry').hidden = busy || !failedItems.length;
        for (const item of items) { item.checkbox.disabled = busy; item.button.disabled = busy; }
    }
    function clearDownload() {
        if (downloadUrl) URL.revokeObjectURL(downloadUrl);
        downloadUrl = ''; downloadFile = null;
        $('image-save-ready').hidden = true;
        $('image-save-ready').removeAttribute('href');
        for (const attribute of ['download', 'target', 'rel', 'referrerpolicy']) $('image-save-ready').removeAttribute(attribute);
        $('image-share').hidden = true;
    }
    function removeEmptyLines(text) {
        return text.split(/\r\n?|\n/).filter(line => line.trim() !== '').join('\n');
    }
    function extract(text, html = false) {
        let links;
        if (html || /<(?:img|a)\b/i.test(text)) {
            const doc = new DOMParser().parseFromString(text, 'text/html');
            const imgs = [...doc.querySelectorAll('img')];
            const base = doc.querySelector('base[href]')?.getAttribute('href');
            links = imgs.length ? imgs.map(img => img.getAttribute('data-source') || img.getAttribute('data-src') || img.getAttribute('src'))
                : [...doc.querySelectorAll('a[href]')].map(a => a.getAttribute('href'));
            links = links.filter(Boolean).map(link => { try { return new URL(link, base).href; } catch { return link; } });
        } else {
            links = text.match(/https?:\/\/[^\s<>"'|\[\]()，；]+/gi) || [];
        }
        return [...new Set(links.flatMap(link => {
            try {
                const url = new URL(link);
                if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return [];
                url.hash = '';
                return [url.href];
            } catch { return []; }
        }))];
    }
    function replaceImages(urls, source) {
        if (!hasAccess()) return;
        if (!urls.length) throw new Error('没有找到有效图片地址，请粘贴完整的 HTTP / HTTPS 图片链接。');
        if (urls.length > MAX_IMAGES) throw new Error(`一次最多载入 ${MAX_IMAGES} 张图片，请分批导入。`);
        clearDownload(); failedItems = []; renderFailedItems();
        $('image-source').textContent = source;
        $('image-grid').replaceChildren();
        items = urls.map((url, index) => {
            const card = document.createElement('article'); card.className = 'image-card';
            // Only fixed markup is inserted; imported content is assigned as properties.
            card.innerHTML = '<label class="image-preview"><img loading="lazy" referrerpolicy="no-referrer"><input type="checkbox"></label><div class="image-card-footer"><span></span><div class="image-card-actions"><a class="copy-btn" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">打开原图</a><button type="button" class="copy-btn">下载</button></div></div>';
            const img = card.querySelector('img'), checkbox = card.querySelector('input'), button = card.querySelector('button'), original = card.querySelector('a');
            const number = index + 1;
            img.alt = `图片 ${number}`; img.src = url;
            img.addEventListener('error', () => { img.alt = `图片 ${number} 预览失败，仍可尝试下载`; });
            checkbox.setAttribute('aria-label', `选择图片 ${number}`);
            checkbox.addEventListener('change', update);
            card.querySelector('span').textContent = `图片 ${number}`;
            button.setAttribute('aria-label', `下载图片 ${number}`);
            original.href = url; original.setAttribute('aria-label', `打开图片 ${number} 原图`);
            const item = { url, number, checkbox, button };
            button.addEventListener('click', () => requestDownload([item]));
            $('image-grid').appendChild(card);
            return item;
        });
        update();
        say(`已载入 ${items.length} 张图片。确认下载后逐张保存，也可打开原图手动保存。`);
        if (dialog.open) dialog.close();
        $('image-links').value = '';
    }
    function inputError(message) {
        $('image-input-error').textContent = message;
        $('image-input-error').hidden = false;
    }
    async function loadFile(file) {
        if (busy || !hasAccess()) return;
        if (!file || !/\.html?$/i.test(file.name)) { say('请选择 HTML 文件。', true); return; }
        if (file.size > 10 * 1024 * 1024) { say('HTML 文件不能超过 10 MB。', true); return; }
        const version = ++sourceVersion;
        try {
            const text = await file.text();
            if (version === sourceVersion) replaceImages(extract(text, true), file.name);
        } catch (error) { if (dialog.open) inputError(error.message); else say(error.message, true); }
    }
    function imageFilename(item, blob, response) {
        const disposition = response.headers.get('Content-Disposition') || '';
        const match = disposition.match(/filename\*=UTF-8''([^;]+)/i) || disposition.match(/filename="([^"]+)"/i);
        let name = response.headers.get('X-Image-Filename') || match?.[1] || new URL(item.url).pathname.split('/').pop() || `图片-${item.number}`;
        try { name = decodeURIComponent(name); } catch { /* Preserve malformed escapes as literal text. */ }
        name = name.replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g, '_').replace(/^\.+/, '').trim().slice(0, 140) || `图片-${item.number}`;
        if (!/\.(?:jpe?g|png|gif|webp|avif|svg|bmp|tiff?|ico)$/i.test(name)) {
            const extension = { 'image/jpeg': 'jpg', 'image/svg+xml': 'svg', 'image/x-icon': 'ico', 'image/vnd.microsoft.icon': 'ico' }[blob.type] || blob.type.split('/')[1]?.replace(/[^a-z0-9]/gi, '') || 'img';
            name += '.' + extension;
        }
        return name;
    }
    async function readImage(item, api) {
        const controller = new AbortController();
        activeRequest = controller;
        const timer = setTimeout(() => controller.abort(), 50000);
        try {
            const token = await window.XworkAuth?.getToken?.();
            if (cancelled) throw new DOMException('Cancelled', 'AbortError');
            const headers = { 'Content-Type': 'application/json' };
            if (token) headers.Authorization = `Bearer ${token}`;
            const response = await fetch(`${api}/api/image`, { method: 'POST', credentials: 'omit', headers,
                body: JSON.stringify({ url: item.url }), signal: controller.signal });
            if (!response.ok) {
                const data = await response.json().catch(() => ({}));
                throw Object.assign(new Error(data.error || `下载失败（${response.status}）`), { status: response.status });
            }
            if (Number(response.headers.get('Content-Length')) > MAX_FILE_BYTES) {
                controller.abort(); throw new Error('图片超过自动读取大小，请打开原图保存');
            }
            const blob = await response.blob();
            if (!blob.size || !blob.type.startsWith('image/')) throw new Error('链接返回的内容不是图片');
            if (blob.size > MAX_FILE_BYTES) throw new Error('图片超过自动读取大小，请打开原图保存');
            return { blob, name: imageFilename(item, blob, response) };
        } finally { clearTimeout(timer); activeRequest = null; }
    }
    function saveImage(file, multiple) {
        // Keep only the latest object URL. Previous files have already been
        // handed to the browser before the next image is fetched.
        clearDownload();
        downloadFile = new File([file.blob], file.name, { type: file.blob.type });
        downloadUrl = URL.createObjectURL(downloadFile);
        const save = $('image-save-ready');
        save.href = downloadUrl; save.download = file.name;
        save.textContent = multiple ? '重新保存最后一张' : '保存图片'; save.hidden = false;
        $('image-share').textContent = multiple ? '分享最后一张 / 存储到文件' : '分享 / 存储到文件';
        let canShare = false;
        try { canShare = !!navigator.canShare?.({ files: [downloadFile] }); } catch { /* Sharing support must not prevent saving. */ }
        $('image-share').hidden = !canShare;
        save.click();
    }
    function failureReason(error) {
        if (error.name === 'AbortError') return '读取图片超时，请重试或打开原图保存';
        if (error instanceof TypeError) return '下载服务暂时无法连接，请稍后重试';
        return error.message || '图片暂时无法获取';
    }
    function renderFailedItems() {
        const area = $('image-fallbacks');
        const list = $('image-fallback-list'); list.replaceChildren();
        area.hidden = !failedItems.length;
        $('image-fallback-count').textContent = failedItems.length;
        for (const item of failedItems) {
            const row = document.createElement('li');
            const info = document.createElement('div'); info.className = 'image-failure-info';
            const label = document.createElement('span'); label.textContent = `图片 ${item.number}`;
            const reason = document.createElement('small'); reason.textContent = item.reason || '图片尚未完成保存';
            const link = document.createElement('a'); link.className = 'copy-btn'; link.href = item.url;
            link.textContent = '打开原图保存'; link.setAttribute('aria-label', `打开图片 ${item.number} 原图保存`);
            link.target = '_blank'; link.rel = 'noopener noreferrer'; link.referrerPolicy = 'no-referrer';
            info.append(label, reason); row.append(info, link); list.appendChild(row);
        }
    }
    function pauseBetweenFiles() {
        return new Promise(resolve => {
            const timer = setTimeout(done, 1000);
            function done() { clearTimeout(timer); resumeDownloads = null; resolve(); }
            resumeDownloads = done;
        });
    }
    function cancelDownload() {
        cancelled = true; activeRequest?.abort(); resumeDownloads?.(); update();
    }
    function resetImages() {
        sourceVersion++;
        if (busy) cancelDownload();
        for (const popup of [dialog, $('image-api-dialog')]) if (popup.open) popup.close();
        items = []; failedItems = []; pendingDownloads = []; dragDepth = 0;
        clearDownload(); renderFailedItems();
        $('image-grid').replaceChildren();
        $('image-links').value = ''; $('image-file-input').value = '';
        $('image-input-error').hidden = true;
        $('image-source').textContent = initialSource;
        section.classList.remove('is-dragging');
        say(''); update();
    }
    function requestDownload(list) {
        if (busy || !hasAccess() || !list.length) return;
        pendingDownloads = [...list];
        $('image-api-count').textContent = list.length;
        $('image-api-confirm').textContent = `确认下载（${list.length}）`;
        $('image-api-dialog').showModal();
    }
    async function download(list) {
        if (busy || !hasAccess() || !list.length) return;
        const version = sourceVersion;
        const api = String(window.XWORK_IMAGE_API || '').replace(/\/$/, '');
        if (!api) { say('下载服务尚未配置，请打开原图手动保存。', true); return; }
        busy = true; cancelled = false; update();
        let started = 0, processed = 0, stopReason = '';
        try {
            await window.XworkAuth?.requireAccess?.();
            if (cancelled) return;
            failedItems = []; clearDownload(); renderFailedItems();
            for (let index = 0; index < list.length && !cancelled; index++) {
                const item = list[index];
                say(`正在获取 ${index + 1} / ${list.length} 张图片…${list.length > 1 ? '请允许浏览器下载多个文件。' : ''}`);
                try {
                    const file = await readImage(item, api);
                    if (cancelled) break;
                    saveImage(file, list.length > 1); started++;
                } catch (error) {
                    if (cancelled) break;
                    failedItems.push({ ...item, reason: failureReason(error) });
                    if ([401, 403, 429, 503].includes(error.status)) {
                        failedItems.push(...list.slice(index + 1).map(remaining => ({ ...remaining, reason: '本次下载已停止，尚未尝试此图片' })));
                        stopReason = error.message;
                        if (error.status === 401) await window.XworkAuth?.expire?.();
                        else if (error.status === 403) await window.XworkAuth?.open?.(error.message);
                        processed++; break;
                    }
                }
                processed++;
                // Space out individual saves and retain the latest file while
                // the browser starts it, without buffering the whole selection.
                if (!cancelled && index < list.length - 1) await pauseBetweenFiles();
            }
            if (version !== sourceVersion) return;
            renderFailedItems();
            const parts = [];
            if (cancelled) parts.push('已取消。');
            if (started) parts.push(`已发起 ${started} 张图片下载。`);
            if (failedItems.length) {
                parts.push(`${failedItems.length} 张图片未能自动保存，原因见下方。`);
                parts.push('可重试或打开原图手动保存。');
            }
            if (stopReason) parts.push(stopReason + '。');
            if (cancelled && processed < list.length) parts.push(`本次处理了 ${processed} / ${list.length} 张。`);
            if (started > 1) parts.push('请在浏览器下载列表中确认保存结果；如只保存一张，请允许此网站下载多个文件。');
            else if (started) parts.push('如未自动保存，请点击保存按钮。');
            say(parts.join(''), !!failedItems.length || !!stopReason);
        } catch (error) { if (version === sourceVersion) say(`下载未开始：${error.message}`, true); }
        finally {
            busy = false; cancelled = false; update();
            if (version === sourceVersion && hasAccess()) {
                try { await window.XworkAuth?.refreshAccess?.(); } catch { /* The account UI reports permission refresh errors. */ }
            }
        }
    }
    function openDialog() {
        if (busy || !hasAccess()) return;
        $('image-input-error').hidden = true;
        dialog.showModal(); $('image-links').focus();
    }
    $('image-replace').addEventListener('click', openDialog);
    $('image-empty').addEventListener('click', openDialog);
    $('image-dialog-close').addEventListener('click', () => dialog.close());
    $('image-links').addEventListener('input', () => { $('image-input-error').hidden = true; });
    $('image-links').addEventListener('paste', event => {
        const text = event.clipboardData?.getData('text/plain');
        if (!text) return;
        const input = event.currentTarget;
        const prefix = input.value.slice(0, input.selectionStart) + text;
        const combined = prefix + input.value.slice(input.selectionEnd);
        const cleaned = removeEmptyLines(combined);
        if (cleaned === combined) return;
        event.preventDefault();
        input.setRangeText(cleaned, 0, input.value.length, 'end');
        const caret = removeEmptyLines(prefix).length;
        input.setSelectionRange(caret, caret);
        input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    $('image-import-html').addEventListener('click', () => $('image-file-input').click());
    $('image-file-input').addEventListener('change', event => { loadFile(event.target.files[0]); event.target.value = ''; });
    $('image-use-links').addEventListener('click', () => {
        try {
            if ($('image-links').value.length > 10 * 1024 * 1024) throw new Error('输入内容过长，请分批导入');
            $('image-links').value = removeEmptyLines($('image-links').value);
            sourceVersion++; replaceImages(extract($('image-links').value), '已载入粘贴的图片链接');
        } catch (error) { inputError(error.message); }
    });
    $('image-select-all').addEventListener('change', event => { items.forEach(item => { item.checkbox.checked = event.target.checked; }); update(); });
    $('image-download').addEventListener('click', () => requestDownload(items.filter(item => item.checkbox.checked)));
    $('image-cancel').addEventListener('click', cancelDownload);
    $('image-api-cancel').addEventListener('click', () => $('image-api-dialog').close());
    $('image-api-close').addEventListener('click', () => $('image-api-dialog').close());
    $('image-api-dialog').addEventListener('close', () => { pendingDownloads = []; });
    $('image-api-confirm').addEventListener('click', () => {
        const selected = [...pendingDownloads]; pendingDownloads = [];
        $('image-api-dialog').close(); download(selected);
    });
    $('image-retry').addEventListener('click', () => requestDownload(failedItems));
    window.addEventListener('xwork-download-access-change', event => {
        if (event.detail.allowed) say('已登录，可选择图片后下载。');
        else resetImages();
    });
    $('image-share').addEventListener('click', async () => {
        try { await navigator.share({ files: [downloadFile] }); }
        catch (error) { if (error.name !== 'AbortError') say('分享失败，请使用保存按钮。', true); }
    });
    section.addEventListener('dragover', event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); });
    section.addEventListener('dragenter', event => {
        if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); dragDepth++; section.classList.add('is-dragging'); }
    });
    section.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; section.classList.remove('is-dragging'); } });
    section.addEventListener('drop', event => { event.preventDefault(); dragDepth = 0; section.classList.remove('is-dragging'); loadFile(event.dataTransfer.files[0]); });
    window.addEventListener('pagehide', event => { if (!event.persisted) clearDownload(); });
})();
