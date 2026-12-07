'use strict';

const { randomUUID } = require('node:crypto');
const shareIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const maxBytes = 16 * 1024 * 1024;

function readConversation(html, shareId) {
    // Parse the public document's inert JSON, never its markup or scripts.
    const match = /<script\b[^>]*\sid="__WEB_MOBILE_DATA__"[^>]*>([\s\S]*?)<\/script>/i.exec(html);
    const conversation = match && JSON.parse(match[1]).conversation;
    if (conversation?.sharedContent?.canonicalPath !== '/share/' + shareId ||
        !Array.isArray(conversation.messages)) throw Error('No public transcript');

    let parentMessageId = '00000000-0000-0000-0000-000000000000';
    const messages = [];
    for (const turn of conversation.messages) {
        if (turn.role !== 'user' && turn.role !== 'assistant') continue;
        const text = typeof turn.content === 'string' ? turn.content.trim() : '';
        const omitted = Boolean(turn.maskedUploads?.length || turn.attachments?.length);
        if (!text && !omitted) throw Error('Unsupported message content');
        const messageId = randomUUID();
        messages.push({ messageId, parentMessageId, isCreatedByUser: turn.role === 'user',
            sender: turn.role === 'user' ? 'User' : 'ChatGPT',
            text: [text, omitted ? '〔附件未导入〕' : ''].filter(Boolean).join('\n\n') });
        parentMessageId = messageId;
    }
    if (!messages.length) throw Error('Empty public transcript');
    return { conversationId: randomUUID(), title: conversation.title || 'ChatGPT', messages };
}

async function fetchConversation(shareId) {
    if (!shareIdPattern.test(shareId)) throw Error('Invalid share ID');
    const response = await fetch('https://chatgpt.com/share/' + shareId, {
        redirect: 'error', signal: AbortSignal.timeout(15000),
        headers: { Accept: 'text/html', 'User-Agent': 'Xwork/1.0',
            'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document' },
    });
    if (!response.ok || !response.headers.get('content-type')?.startsWith('text/html')) {
        await response.body?.cancel();
        throw Error('Public page unavailable');
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
        size += chunk.length;
        if (size > maxBytes) throw Error('Document too large');
        chunks.push(chunk);
    }
    return readConversation(Buffer.concat(chunks).toString('utf8'), shareId);
}

async function preview(req, res) {
    res.set('Cache-Control', 'private, no-store');
    const id = req.body?.shareId;
    if (typeof id !== 'string' || !shareIdPattern.test(id)) return res.sendStatus(400);
    try {
        res.json(await fetchConversation(id));
    } catch {
        res.status(422).json({ message: 'Unable to read this public ChatGPT conversation.' });
    }
}

// Derive from the active route so other deployed changes survive a reinstall.
function mountPreview(source) {
    const anchor = 'const { importIpLimiter, importUserLimiter } = createImportLimiters();';
    const route = "router.post('/chatgpt/preview', importIpLimiter, importUserLimiter, require('./xwork-chatgpt-share.cjs').preview);";
    if (source.split(anchor).length !== 2 || !source.slice(0, source.indexOf(anchor)).includes('router.use(requireJwtAuth);')) {
        throw Error('Unsupported conversation router');
    }
    return source.includes(route) ? source : source.replace(anchor, anchor + '\n' + route);
}

module.exports = { preview, fetchConversation, readConversation, mountPreview };
if (process.argv[1] === '-' && process.argv[2] === 'xwork-prepare-import') {
    process.stdout.write(mountPreview(require('node:fs').readFileSync('/app/api/server/routes/convos.js', 'utf8')));
}
