'use strict';
// lib/chresolve.js — channel invite code -> @newsletter JID.
// Android identity par newsletterMetadata('invite') ka jawab argo binary hota hai (JSON nahi), is liye
// seedha newsletterMetadata kaam nahi karta. Ye resolver raw mex scan -> metadata -> channel page fetch try karta hai.
// .jid, .chreact, .chpoll, panel (channel add/follow) sab yahi istemal karte hain.
const JID_NL_RE = /(120363\d{12})@newsletter/;
const jidTimeout = (p, ms) => {
    let t;
    return Promise.race([Promise.resolve(p),
        new Promise((_, rej) => { t = setTimeout(() => rej(new Error('timeout')), ms); })]
    ).finally(() => clearTimeout(t));
};
const scanForNewsletterJid = (node, depth = 0) => {
    if (!node || depth > 8) return null;
    if (Buffer.isBuffer(node) || node instanceof Uint8Array) {
        const mm = Buffer.from(node).toString('latin1').match(JID_NL_RE);
        return mm ? mm[1] + '@newsletter' : null;
    }
    if (typeof node === 'string') {
        const mm = node.match(JID_NL_RE);
        return mm ? mm[1] + '@newsletter' : null;
    }
    if (Array.isArray(node)) {
        for (const x of node) { const r = scanForNewsletterJid(x, depth + 1); if (r) return r; }
        return null;
    }
    if (typeof node === 'object') {
        if (typeof node.id === 'string' && node.id.endsWith('@newsletter')) return node.id;
        if (typeof node.jid === 'string' && node.jid.endsWith('@newsletter')) return node.jid;
        for (const k of Object.keys(node)) {
            if (k === 'attrs') continue; // apni query ke attrs nahi
            const r = scanForNewsletterJid(node[k], depth + 1);
            if (r) return r;
        }
    }
    return null;
};

async function resolveChannelJid(conn, code) {
    global.__ashuChJidCache = global.__ashuChJidCache || new Map();
    const cached = global.__ashuChJidCache.get(code);
    if (cached) return { jid: cached, source: 'cache' };
    const tried = [];
    const done = (jid, source) => {
        if (jid) global.__ashuChJidCache.set(code, jid);
        console.log('[JID] channel ' + code + ' -> ' + (jid || 'fail') + ' via ' + source +
            (tried.length ? ' (tried: ' + tried.join(',') + ')' : ''));
        return { jid, source, tried };
    };
    // 1) Raw mex scan (Android argo par bhi JID milta hai)
    if (typeof conn.query === 'function') {
        try {
            const res = await jidTimeout(conn.query({
                tag: 'iq',
                attrs: { id: (conn.generateMessageTag ? conn.generateMessageTag() : String(Date.now())), type: 'get', to: 's.whatsapp.net', xmlns: 'w:mex' },
                content: [{ tag: 'query', attrs: { query_id: '6620195908089573' }, content: Buffer.from(JSON.stringify({
                    variables: {
                        fetch_creation_time: true,
                        fetch_full_image: true,
                        fetch_viewer_metadata: true,
                        input: { key: code, type: 'INVITE' }
                    }
                }), 'utf-8') }]
            }), 8000);
            const jid = scanForNewsletterJid(res);
            if (jid) return done(jid, 'mex-raw-scan');
            tried.push('mex-raw:no-jid');
        } catch (e) {
            const jid = scanForNewsletterJid(String((e && e.message) || '')) ||
                scanForNewsletterJid(e && e.data && e.data.preview);
            if (jid) return done(jid, 'mex-raw-argo-scan');
            tried.push('mex-raw:' + String((e && e.message) || e).slice(0, 40));
        }
    }
    // 2) newsletterMetadata invite (+ argo error scan)
    if (typeof conn.newsletterMetadata === 'function') {
        try {
            const meta = await jidTimeout(conn.newsletterMetadata('invite', code), 8000);
            const jid = (meta && (meta.id || meta.jid)) || scanForNewsletterJid(meta);
            if (jid && String(jid).endsWith('@newsletter')) return done(jid, 'newsletterMetadata');
            tried.push('meta:no-jid');
        } catch (e) {
            const jid = scanForNewsletterJid(String((e && e.message) || '')) ||
                scanForNewsletterJid(e && e.data && e.data.preview);
            if (jid) return done(jid, 'meta-argo-scan');
            tried.push('meta:' + String((e && e.message) || e).slice(0, 40));
        }
    }
    // 3) Channel page fetch scan
    try {
        const ctl = new AbortController();
        const t = setTimeout(() => ctl.abort(), 8000);
        try {
            const r = await fetch('https://whatsapp.com/channel/' + encodeURIComponent(code),
                { signal: ctl.signal, headers: { 'User-Agent': 'Mozilla/5.0' } });
            const html = await r.text();
            const jid = scanForNewsletterJid(html) ||
                ((html.match(/"(?:newsletter_?id|newsletterJid|jid|id)"\s*:\s*"(120363\d{12})(?:@newsletter)?"/i) || [])[1]
                    ? html.match(/"(?:newsletter_?id|newsletterJid|jid|id)"\s*:\s*"(120363\d{12})(?:@newsletter)?"/i)[1] + '@newsletter'
                    : null);
            if (jid) return done(jid, 'page');
            tried.push('page:no-jid');
        } finally { clearTimeout(t); }
    } catch (e) { tried.push('page:' + String((e && e.message) || e).slice(0, 40)); }
    return done(null, 'none');
}

function inviteCodeFromLink(link) {
    const m = String(link || '').match(/whatsapp\.com\/channel\/([A-Za-z0-9_-]+)/i);
    return m ? m[1] : null;
}

module.exports = { resolveChannelJid, scanForNewsletterJid, inviteCodeFromLink };
