'use strict';

const { randomBytes } = require('node:crypto');
const ENTRY_PATH = '/xwork/entry';
const PROOF_TTL = 30000;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const STATE = /^[a-zA-Z0-9_-]{24,64}$/;

function createSessionMatcher(deps) {
  return async (subject, cookies) => {
    if (cookies.token_provider !== 'librechat' || !cookies.refreshToken) return false;
    const token = deps.verifyRefreshToken(cookies.refreshToken);
    if (!token || typeof token !== 'object' || !/^[a-f0-9]{24}$/i.test(token.id || '')) return false;
    const [user, session] = await Promise.all([
      deps.getUser(token.id),
      deps.findSession({ userId: token.id, refreshToken: cookies.refreshToken }, { lean: true }),
    ]);
    if (!user || user.provider !== 'openid' || user.openidId !== subject || user.tenantId || user.orgId ||
        user.agentTriggerDeletionStartedAt || user.openidIssuer && user.openidIssuer !== deps.issuer ||
        deps.isTokenRetired({ issuedAt: token.iat, issuedAtMs: token.issuedAtMs }, user) ||
        deps.requiresEnrollment(user)) return false;
    return !!session && new Date(session.expiration).getTime() > (deps.now || Date.now)();
  };
}

function createEntryHandlers(config, deps) {
  const now = deps.now || Date.now;
  // Single-instance deployment: one-use, memory-only handoffs expire after 30 seconds.
  // Neither an access token nor an account identifier enters the navigation URL.
  const tickets = new Map();
  const headers = res => res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY' });
  // Only the first-party tools site may include the chat session on this POST.
  const direct = req => req.get('origin') === 'https://tools.xyh.com.de' &&
    config.chatOrigin === 'https://chat.xyh.com.de' && req.query?.resume === '1';
  function cors(req, res) {
    headers(res);
    const origin = req.get('origin');
    if (!origin || (origin !== config.origin && !config.additionalOrigins?.includes(origin))) {
      res.status(403).send('请从 Xwork 进入聊天。'); return false;
    }
    if (direct(req)) res.set('Access-Control-Allow-Credentials', 'true');
    res.set({ 'Access-Control-Allow-Origin': origin, Vary: 'Origin' });
    return true;
  }
  function prune() { for (const [key, value] of tickets) if (value.exp <= now()) tickets.delete(key); }
  function reauthenticate(res, clear = false) {
    if (clear) deps.clearAuthCookies(res);
    deps.onResult?.('reauth');
    res.set('Server-Timing', 'xwork_entry;desc="reauth"');
    return res.redirect(303, '/oauth/openid');
  }
  const handlers = {
    options(req, res) {
      if (!cors(req, res)) return;
      res.set({ 'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, ngrok-skip-browser-warning', 'Access-Control-Max-Age': '600' });
      return res.status(204).send();
    },
    async prepare(req, res) {
      if (!cors(req, res)) return;
      const header = req.get('authorization');
      const token = typeof header === 'string' && /^Bearer ([A-Za-z0-9._-]{1,12000})$/.exec(header)?.[1];
      if (!token) {
        return res.status(400).send('连接请求无效，请重新进入聊天。');
      }
      try {
        // Supabase verifies the live account; a browser-supplied user ID is never trusted.
        const identity = await deps.verifyIdentity(token);
        if (!identity || typeof identity.id !== 'string' || !UUID.test(identity.id)) {
          deps.onResult?.('identity_rejected');
          return res.status(401).json({ code: 'REAUTH_REQUIRED' });
        }
        if (direct(req) && req.cookies?.refreshToken && req.cookies.token_provider) {
          const started = now();
          let matches = false;
          try { matches = await deps.matchesSession(identity.id, req.cookies); }
          catch { /* Preserve the existing verification and login fallback. */ }
          if (matches) {
            const duration = Math.max(0, now() - started);
            deps.onResult?.('resume', duration);
            res.set('Server-Timing', `xwork_entry;desc="resume";dur=${duration}`);
            return res.json({ resumed: true });
          }
        }
        prune();
        if (tickets.size >= 512) return res.status(503).json({ code: 'REAUTH_REQUIRED' });
        const state = randomBytes(24).toString('base64url');
        tickets.set(state, { sub: identity.id, exp: now() + PROOF_TTL });
        res.set('Server-Timing', 'xwork_entry;desc="verified"');
        // A chat-origin relay makes native Strict cookies available before verification.
        return res.json({ entryURL: `${config.chatOrigin}${ENTRY_PATH}/continue?state=${state}` });
      } catch (error) {
        const limited = error?.status === 429;
        deps.onResult?.(limited ? 'identity_rate_limited' : 'identity_unavailable');
        return res.status(limited ? 429 : 503).json({ code: 'REAUTH_REQUIRED' });
      }
    },
    async continue(req, res) {
      headers(res);
      const state = req.query?.state;
      if (typeof state !== 'string' || !STATE.test(state)) return reauthenticate(res);
      prune();
      if (!tickets.has(state)) return reauthenticate(res);
      if (req.cookies?.refreshToken && req.cookies?.token_provider) return handlers.verify(req, res);
      // Native cookies are SameSite=Strict. Commit a document on the chat origin
      // before its same-origin navigation, without changing the cookie policy.
      const nonce = randomBytes(18).toString('base64url');
      const next = `${ENTRY_PATH}/verify?state=${state}`;
      res.set({ 'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'`,
        'Server-Timing': 'xwork_entry;desc="relay"' });
      return res.type('html').send(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>正在进入聊天</title><style>body{font:16px system-ui;margin:40px;color:#52617b}</style><p role="status">正在进入聊天…</p><script nonce="${nonce}">location.replace(${JSON.stringify(next)});</script><noscript><a href="${next}">继续聊天</a></noscript></html>`);
    },
    async verify(req, res) {
      const started = now();
      headers(res);
      const state = req.query?.state;
      if (typeof state !== 'string' || !STATE.test(state)) return reauthenticate(res);
      prune();
      const proof = tickets.get(state);
      tickets.delete(state);
      if (!proof) return reauthenticate(res);
      try {
        if (await deps.matchesSession(proof.sub, req.cookies || {})) {
          const duration = Math.max(0, now() - started);
          deps.onResult?.('resume', duration);
          res.set('Server-Timing', `xwork_entry;desc="resume";dur=${duration}`);
          return res.redirect(303, '/c/new');
        }
      } catch { /* An unavailable or stale session takes the existing OIDC path. */ }
      return reauthenticate(res, true);
    },
  };
  return handlers;
}

async function matchesNativeSession(subject, cookies) {
  if (process.env.OPENID_REUSE_TOKENS !== 'false') return false;
  const db = require('~/models'), api = require('@librechat/api'), jwt = require('jsonwebtoken');
  const matches = createSessionMatcher({ issuer: process.env.OPENID_ISSUER?.replace(/\/$/, ''),
    verifyRefreshToken: value => jwt.verify(value, process.env.JWT_REFRESH_SECRET, { algorithms: ['HS256'] }),
    getUser: id => db.getUserById(id,
      '_id provider openidId openidIssuer tenantId orgId twoFactorEnabled twoFactorEnrolledAt credentialsChangedAt agentTriggerDeletionStartedAt'),
    findSession: db.findSession,
    isTokenRetired: api.isTokenRetired,
    requiresEnrollment: api.isTwoFactorEnrollmentRequired,
  });
  return require('@librechat/data-schemas').runAsSystem(() => matches(subject, cookies));
}

function mount(app) {
  const fs = require('node:fs'), express = require('express'), cookie = require('cookie');
  const settings = JSON.parse(fs.readFileSync('/app/api/server/routes/xwork-entry-settings.json', 'utf8'));
  const issuer = process.env.OPENID_ISSUER?.replace(/\/$/, '');
  const authOrigin = new URL(settings.supabaseURL).origin;
  const chatOrigin = new URL(process.env.DOMAIN_CLIENT).origin;
  if (issuer !== authOrigin + '/auth/v1' || !settings.publishableKey || !process.env.JWT_SECRET ||
      new URL(settings.origin).origin !== settings.origin || !settings.origin.startsWith('https://') ||
      !authOrigin.startsWith('https://') || !chatOrigin.startsWith('https://')) {
    throw new Error('Invalid Xwork entry configuration.');
  }
  const native = () => ({ db: require('~/models'), api: require('@librechat/api') });
  const additionalOrigins = settings.additionalOrigins ?? [];
  if (!Array.isArray(additionalOrigins) || additionalOrigins.some(value =>
      typeof value !== 'string' || !value.startsWith('https://') || new URL(value).origin !== value)) {
    throw Error('Expected exact HTTPS origins for Xwork entry');
  }
  const handlers = createEntryHandlers({ origin: settings.origin, additionalOrigins, chatOrigin }, {
    onResult: (mode, duration) => console.info('[xwork-entry]', mode, duration ?? ''),
    async verifyIdentity(token) {
      const response = await fetch(authOrigin + '/auth/v1/user', { redirect: 'error',
        headers: { apikey: settings.publishableKey, Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(5000) });
      if ([401, 403].includes(response.status)) return null;
      if (!response.ok) throw Object.assign(new Error('Identity service unavailable'), { status: response.status });
      const user = await response.json();
      return user.email_confirmed_at ? user : null;
    },
    matchesSession: matchesNativeSession,
    clearAuthCookies(res) {
      for (const name of ['refreshToken', 'token_provider', 'openid_access_token', 'openid_id_token', 'openid_user_id']) {
        res.clearCookie(name, { path: '/', secure: true, sameSite: 'lax' });
      }
      native().api.clearSessionHintCookie(res);
    },
  });
  const router = express.Router();
  const { rateLimit } = require('express-rate-limit');
  router.options('/', handlers.options);
  router.post('/', rateLimit({ windowMs: 60000, limit: 30, standardHeaders: true, legacyHeaders: false }), (req, res) => {
    try { req.cookies = cookie.parse(req.headers.cookie || ''); }
    catch { req.cookies = {}; }
    return handlers.prepare(req, res);
  });
  router.get('/continue', (req, res) => {
    try { req.cookies = cookie.parse(req.headers.cookie || ''); }
    catch { req.cookies = {}; }
    return handlers.continue(req, res);
  });
  router.get('/verify', (req, res) => {
    try { req.cookies = cookie.parse(req.headers.cookie || ''); }
    catch { req.cookies = {}; }
    return handlers.verify(req, res);
  });
  router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    res.set('Cache-Control', 'no-store').status(400).send('连接请求无效，请重新进入聊天。');
  });
  app.use(ENTRY_PATH, router);
}

module.exports = { createEntryHandlers, createSessionMatcher, matchesNativeSession, mount, ENTRY_PATH, PROOF_TTL };
