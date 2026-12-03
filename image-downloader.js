(() => {
    'use strict';
    const $ = id => document.getElementById(id);
    const section = $('image-downloader'), dialog = $('image-source-dialog');
    let items = [], busy = false, cancelled = false, activeRequest, sourceVersion = 0, dragDepth = 0;
    let downloadUrl = '', downloadFile, failedItems = [];
    const MAX_IMAGES = 1000, MAX_BATCH_BYTES = 100 * 1024 * 1024;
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
        $('image-download').textContent = busy ? '正在准备…' : `下载所选（${count}）`;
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
        if (!urls.length) throw new Error('没有找到有效图片地址，请粘贴完整的 HTTP / HTTPS 图片链接。');
        if (urls.length > MAX_IMAGES) throw new Error(`一次最多载入 ${MAX_IMAGES} 张图片，请分批导入。`);
        clearDownload(); failedItems = [];
        $('image-source').textContent = source;
        $('image-grid').replaceChildren();
        items = urls.map((url, index) => {
            const card = document.createElement('article'); card.className = 'image-card';
            // Only fixed markup is inserted; imported content is assigned as properties.
            card.innerHTML = '<label class="image-preview"><img loading="lazy" referrerpolicy="no-referrer"><input type="checkbox"></label><div class="image-card-footer"><span></span><button type="button" class="copy-btn">下载</button></div>';
            const img = card.querySelector('img'), checkbox = card.querySelector('input'), button = card.querySelector('button');
            const number = index + 1;
            img.alt = `图片 ${number}`; img.src = url;
            img.addEventListener('error', () => { img.alt = `图片 ${number} 预览失败，仍可尝试下载`; });
            checkbox.setAttribute('aria-label', `选择图片 ${number}`);
            checkbox.addEventListener('change', update);
            card.querySelector('span').textContent = `图片 ${number}`;
            button.setAttribute('aria-label', `下载图片 ${number}`);
            const item = { url, number, checkbox, button };
            button.addEventListener('click', () => download([item]));
            $('image-grid').appendChild(card);
            return item;
        });
        update();
        say(`已载入 ${items.length} 张图片。单张保存原图，多张合并为 ZIP 文件。`);
        if (dialog.open) dialog.close();
        $('image-links').value = '';
    }
    function inputError(message) {
        $('image-input-error').textContent = message;
        $('image-input-error').hidden = false;
    }
    async function loadFile(file) {
        if (busy) return;
        if (!file || !/\.html?$/i.test(file.name)) { say('请选择 HTML 文件。', true); return; }
        if (file.size > 10 * 1024 * 1024) { say('HTML 文件不能超过 10 MB。', true); return; }
        const version = ++sourceVersion;
        try {
            const text = await file.text();
            if (version === sourceVersion) replaceImages(extract(text, true), file.name);
        } catch (error) { if (dialog.open) inputError(error.message); else say(error.message, true); }
    }
    async function getImage(item, api) {
        activeRequest = new AbortController();
        const timer = setTimeout(() => activeRequest.abort(), 50000);
        try {
            const response = await fetch(`${api}/api/image`, { method: 'POST', credentials: 'omit',
                headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: item.url }), signal: activeRequest.signal });
            if (!response.ok) {
                const data = await response.json().catch(() => ({}));
                throw new Error(data.error || `下载失败（${response.status}）`);
            }
            const blob = await response.blob();
            if (!blob.size || !blob.type.startsWith('image/')) throw new Error('链接返回的内容不是图片');
            if (blob.size > 25 * 1024 * 1024) throw new Error('单张图片不能超过 25 MB');
            let name = response.headers.get('X-Image-Filename') || `图片-${item.number}`;
            try { name = decodeURIComponent(name); } catch { /* Keep literal name. */ }
            name = name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/^\.+/, '').slice(0, 160) || `图片-${item.number}`;
            return { name, blob };
        } finally { clearTimeout(timer); activeRequest = null; }
    }
    function directFilename(item, blob, response) {
        const disposition = response.headers.get('Content-Disposition') || '';
        const match = disposition.match(/filename\*=UTF-8''([^;]+)/i) || disposition.match(/filename="([^"]+)"/i);
        let name = match?.[1] || new URL(item.url).pathname.split('/').pop() || `图片-${item.number}`;
        try { name = decodeURIComponent(name); } catch { /* Keep a literal name when escapes are malformed. */ }
        name = name.replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g, '_').replace(/^\.+/, '').trim().slice(0, 140) || `图片-${item.number}`;
        if (!/\.(?:jpe?g|png|gif|webp|avif|svg|bmp|tiff?|ico)$/i.test(name)) {
            const extension = { 'image/jpeg': 'jpg', 'image/svg+xml': 'svg', 'image/x-icon': 'ico', 'image/vnd.microsoft.icon': 'ico' }[blob.type] || blob.type.split('/')[1]?.replace(/[^a-z0-9]/gi, '') || 'img';
            name += '.' + extension;
        }
        return name;
    }
    async function downloadSingle(item) {
        busy = true; cancelled = false; failedItems = []; clearDownload(); update();
        activeRequest = new AbortController();
        const timer = setTimeout(() => activeRequest?.abort(), 50000);
        say('正在通过浏览器获取原图…');
        try {
            const response = await fetch(item.url, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer', signal: activeRequest.signal });
            if (!response.ok) throw new Error('图片暂时无法读取');
            if (Number(response.headers.get('Content-Length')) > 25 * 1024 * 1024) {
                activeRequest.abort();
                throw new Error('图片较大，请打开原图保存');
            }
            const blob = await response.blob();
            if (cancelled) return;
            if (!blob.size || !blob.type.startsWith('image/') || blob.size > 25 * 1024 * 1024) throw new Error('浏览器无法直接保存此图片');
            const name = directFilename(item, blob, response);
            downloadFile = new File([blob], name, { type: blob.type });
            downloadUrl = URL.createObjectURL(downloadFile);
            const save = $('image-save-ready');
            save.href = downloadUrl; save.download = name; save.textContent = '保存图片'; save.hidden = false;
            $('image-share').hidden = !(navigator.canShare && navigator.canShare({ files: [downloadFile] }));
            save.click();
            say('已通过浏览器发起原图下载。如未自动保存，请点击“保存图片”。');
        } catch {
            if (!cancelled) {
                const save = $('image-save-ready');
                save.href = item.url; save.target = '_blank'; save.rel = 'noopener noreferrer'; save.referrerPolicy = 'no-referrer';
                save.textContent = '打开原图保存'; save.hidden = false;
                say('浏览器未能直接下载这张图片。请点击“打开原图保存”，在图片页面中保存。');
            }
        } finally {
            clearTimeout(timer); activeRequest = null;
            if (cancelled) say('已取消下载。');
            busy = false; cancelled = false; update();
        }
    }
    async function download(list) {
        if (busy || !list.length) return;
        if (list.length === 1) { await downloadSingle(list[0]); return; }
        const api = String(window.XWORK_IMAGE_API || '').replace(/\/$/, '');
        if (!api) { say('图片下载服务尚未连接，暂时可导入和预览图片。', true); return; }
        busy = true; cancelled = false; failedItems = []; clearDownload(); update();
        const files = [], failures = [];
        let total = 0;
        try {
            for (let index = 0; index < list.length && !cancelled; index++) {
                const item = list[index];
                say(`正在获取 ${index + 1} / ${list.length} 张图片…`);
                try {
                    const file = await getImage(item, api);
                    if (cancelled) break;
                    if (total + file.blob.size > MAX_BATCH_BYTES) throw new Error('本次总大小超过 100 MB，请分批下载');
                    total += file.blob.size;
                    if (list.length > 1) file.name = `${String(item.number).padStart(3, '0')}-${file.name}`;
                    files.push(file);
                } catch (error) {
                    if (cancelled) break;
                    failedItems.push(item); failures.push(`图片 ${item.number}：${error.message}`);
                }
            }
            if (files.length) {
                say('正在准备下载文件…');
                const zip = list.length > 1;
                if (zip && failures.length) files.push({ name: '下载失败.txt', blob: new Blob([failures.join('\n')], { type: 'text/plain' }) });
                const blob = zip ? await XworkImageArchive.createZip(files) : files[0].blob;
                const name = zip ? `图片-${new Date().toISOString().slice(0, 10)}.zip` : files[0].name;
                downloadFile = new File([blob], name, { type: blob.type });
                downloadUrl = URL.createObjectURL(downloadFile);
                const save = $('image-save-ready');
                save.href = downloadUrl; save.download = name; save.textContent = `保存${zip ? ' ZIP 文件' : '图片'}`; save.hidden = false;
                $('image-share').hidden = !(navigator.canShare && navigator.canShare({ files: [downloadFile] }));
                save.click();
            }
            const saved = files.filter(file => file.name !== '下载失败.txt').length;
            say(`${cancelled ? '已取消。' : ''}已准备 ${saved} 张图片${failures.length ? `，${failures.length} 张失败。${failures.join('；')}` : '。'}${saved ? '如未自动保存，请点击保存按钮。' : ''}`, !!failures.length);
        } catch (error) { say(`文件准备失败：${error.message}`, true); }
        finally { busy = false; cancelled = false; update(); }
    }
    function openDialog() {
        if (busy) return;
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
    $('image-download').addEventListener('click', () => download(items.filter(item => item.checkbox.checked)));
    $('image-cancel').addEventListener('click', () => { cancelled = true; activeRequest?.abort(); update(); });
    $('image-retry').addEventListener('click', () => download([...failedItems]));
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
