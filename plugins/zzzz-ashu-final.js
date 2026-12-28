// plugins/zz-ashu-chat-tools.js — .del / .block / .unblock / .clear
// zz- prefix: ye file sab se akhir mein load hoti hai, is liye purani
// ported .del (group-only) aur .block (mention-only) par ye wala chalta hai.
const { cmd } = require('../arslan');

const numOf = (jid) => String(jid || '').split('@')[0].split(':')[0].replace(/[^0-9]/g, '');
const isBotJid = (conn, jid) => {
    if (!jid) return false;
    const u = (conn && conn.user) || {};
    return [u.id, u.lid].filter(Boolean).some(x => String(x).split(':')[0] === String(jid).split(':')[0] || numOf(x) === numOf(jid));
};

// Kisi bhi message type ke andar se reply contextInfo nikalo
function ctxInfo(mek) {
    const msg = (mek && mek.message) || {};
    for (const v of Object.values(msg)) {
        if (v && typeof v === 'object' && v.contextInfo && (v.contextInfo.stanzaId || v.contextInfo.quotedMessage)) return v.contextInfo;
        const inner = v && (v.message || (v.viewOnceMessage && v.viewOnceMessage.message));
        if (inner) for (const w of Object.values(inner)) {
            if (w && typeof w === 'object' && w.contextInfo && w.contextInfo.stanzaId) return w.contextInfo;
        }
    }
    return null;
}

// .del — jis message par reply karke likho, wo delete for everyone
cmd({
    pattern: 'del',
    alias: ['delete', 'deleteforeveryone', 'dlt'],
    desc: 'Reply wala message delete for everyone',
    category: 'tools',
    react: '🗑️',
    use: '.del (message par reply karke)',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const from = ctx.from || m.chat;
    try {
        const ci = ctxInfo(mek);
        if (!ci || !ci.stanzaId) return ctx.reply('🗑️ Jis message ko delete karna hai, us par reply karke *.del* likho.');
        const participant = ci.participant || null;
        const fromMe = participant ? isBotJid(conn, participant) : !!mek.key.fromMe;
        const key = { remoteJid: from, id: ci.stanzaId, fromMe };
        if (String(from).endsWith('@g.us') && participant && !fromMe) key.participant = participant;
        await conn.sendMessage(from, { delete: key });
        // Apna .del wala message bhi hata do (chat saaf rahe)
        if (mek.key.fromMe) { try { await conn.sendMessage(from, { delete: mek.key }); } catch (_) {} }
    } catch (e) {
        console.error('[DEL]', e && e.message);
        try { await ctx.reply('❌ Delete nahi ho paya. Apna message ya group admin ho to doosre ka bhi delete hota hai.'); } catch (_) {}
    }
});

function blockTarget(conn, mek, m, ctx) {
    const from = ctx.from || m.chat;
    const ci = ctxInfo(mek);
    const mentioned = (ctx.mentionedJid && ctx.mentionedJid[0]) || (ci && ci.mentionedJid && ci.mentionedJid[0]);
    if (mentioned) return mentioned;
    if (ci && ci.participant && !isBotJid(conn, ci.participant)) return ci.participant;
    if (ctx.quotedTarget && !isBotJid(conn, ctx.quotedTarget)) return ctx.quotedTarget;
    // Inbox: jiski chat mein likha, wahi block/unblock
    if (String(from).endsWith('@s.whatsapp.net') || String(from).endsWith('@lid')) return from;
    const argNum = String(ctx.q || ctx.text || '').replace(/[^0-9]/g, '');
    if (argNum.length >= 10) return argNum + '@s.whatsapp.net';
    return null;
}

async function doBlock(conn, mek, m, ctx, action) {
    const from = ctx.from || m.chat;
    try {
        if (!ctx.isOwner && !mek.key.fromMe) return ctx.reply('🔒 Ye command sirf bot owner ke liye hai.');
        const target = blockTarget(conn, mek, m, ctx);
        if (!target) return ctx.reply(action === 'block'
            ? '🚫 Jiski chat mein ho wahan *.block* likho, ya group mein reply/mention karke *.block* likho.'
            : '✅ Jiski chat mein ho wahan *.unblock* likho, ya reply/mention karke *.unblock* likho.');
        if (isBotJid(conn, target)) return ctx.reply('❌ Khud ko block nahi kar sakte.');
        await conn.updateBlockStatus(target, action);
        const label = action === 'block' ? '🚫 Block ho gaya' : '✅ Unblock ho gaya';
        try { await conn.sendMessage(from, { text: `${label}: @${numOf(target)}`, mentions: [target] }, { quoted: mek }); } catch (_) {}
    } catch (e) {
        console.error('[BLOCK]', action, e && e.message);
        try { await ctx.reply(`❌ ${action === 'block' ? 'Block' : 'Unblock'} nahi ho paya, dobara try karo.`); } catch (_) {}
    }
}

cmd({
    pattern: 'block',
    alias: ['blk', 'blok'],
    desc: 'Jiski chat mein likho use block karo',
    category: 'owner',
    react: '🚫',
    use: '.block (usi ki chat mein)',
    filename: __filename
}, async (conn, mek, m, ctx) => doBlock(conn, mek, m, ctx, 'block'));

cmd({
    pattern: 'unblock',
    alias: ['unb', 'unblk', 'unblok'],
    desc: 'Jiski chat mein likho use unblock karo',
    category: 'owner',
    react: '✅',
    use: '.unblock (usi ki chat mein)',
    filename: __filename
}, async (conn, mek, m, ctx) => doBlock(conn, mek, m, ctx, 'unblock'));

// .clear — jis chat mein likho, usi chat ki saari chat clear (apni taraf se)
//
// v8 root-cause fix (v7 live test: chat clear nahi hui):
// v7 ka shape sahi tha ({ clear: true, lastMessages }, Baileys rc14
// chat-utils clearChatAction, regular_high, apiVersion 6) magar range
// ke sar par bot ka abhi bheja hua synthetic "🧹 clear ho rahi hai"
// notice tha — phone ne wo message abhi store hi nahi kiya hota jab
// app-state patch pohanchta hai, to phone range ko chat ke tail se
// match na karke patch chup-chaap ignore kar deta hai. Self/own-only
// chat mein to range sirf wahi notice tha (received message koi nahi).
// v8:
// 1) Koi pre-notice nahi. Range sirf asal messages: sab se naya pehle,
//    range last RECEIVED message par khatam (Baileys Types ki shart),
//    zyada se zyada 20; received na mile/bohat peeche ho to sirf
//    .clear wala message khud (wo phone par pakka maujood hai).
// 2) DM mein @lid aur @s.whatsapp.net dono forms par patch: phone chat
//    ko jis form se key karta hai wahi lagega, doosra inert hai
//    (index alag hai, dono app-state mein rehte hain).
// 3) Pehle regular_high resync (app-state drift par patch 409/no-op
//    ho jata hai), 409/conflict par ek resync+retry.
// Kamyabi par koi message nahi bhejte — chat khali hona hi saboot hai
// (.clear wala message bhi gayab). Fail par short code (C1/C2/...).
const clearTs = (v) => {
    let n = 0;
    if (v && typeof v === 'object') {
        if (typeof v.toNumber === 'function') n = v.toNumber();
        else if (typeof v.low === 'number') n = (v.low >>> 0) + (v.high || 0) * 4294967296;
    } else n = Number(v) || 0;
    if (n > 1e12) n = Math.floor(n / 1000); // ms -> seconds
    return Math.floor(n);
};

const clearKey = (key, jid) => {
    const out = { remoteJid: jid, id: key.id, fromMe: !!key.fromMe };
    if (String(jid).endsWith('@g.us') && key.participant) {
        const p = String(key.participant).split('@');
        out.participant = p[0].split(':')[0] + '@' + (p[1] || 's.whatsapp.net');
    }
    return out;
};

function clearRange(conn, mek, jid, forms) {
    const pool = [];
    const store = conn.arslanStore && conn.arslanStore.messages;
    if (store) for (const k of forms) if (Array.isArray(store[k])) pool.push(...store[k]);
    pool.push(mek);

    const now = Math.floor(Date.now() / 1000);
    const seen = new Set();
    const entries = [];
    for (const msg of pool) {
        if (!msg || !msg.key || !msg.key.id) continue;
        const ts = clearTs(msg.messageTimestamp);
        if (!ts || ts > now + 120) continue;
        // Reaction/protocol-only entries asal chat messages nahi hain
        const types = Object.keys(msg.message || {});
        if (types.length && types.every(t => t === 'reactionMessage' || t === 'protocolMessage')) continue;
        const dedupe = msg.key.id + '|' + (msg.key.fromMe ? '1' : '0');
        if (seen.has(dedupe)) continue;
        seen.add(dedupe);
        entries.push({ key: clearKey(msg.key, jid), messageTimestamp: ts });
    }
    entries.sort((a, b) => b.messageTimestamp - a.messageTimestamp);

    // .clear wala message range mein lazmi ho (phone par pakka hai)
    const mekEntry = entries.find(e => e.key.id === mek.key.id);
    const recvIdx = entries.findIndex(e => !e.key.fromMe);
    let range;
    if (recvIdx >= 0 && recvIdx < 20 && mekEntry && entries.indexOf(mekEntry) <= recvIdx) {
        range = entries.slice(0, recvIdx + 1);
    } else {
        range = mekEntry ? [mekEntry] : entries.slice(0, 1);
    }
    return { range, hasRecv: recvIdx >= 0 };
}

// v18: sari ki sari chat clear — app-state patch hi asal Clear Chat hai
// (doosre ke messages bhi apni taraf se gayab). 409 ki do wajahen:
//  a) myAppStateKeyId creds mein hai magar key file session mein nahi
//     (Mongo se sirf creds restore hote hain, key files local hoti hain)
//     -> phone se history/key-share trigger karke key ka intezaar karo.
//  b) regular_high LTHash state drift/corrupt -> version state reset
//     karke snapshot resync, phir patch retry.
async function clearKeyPresent(conn) {
    try {
        const creds = conn.authState && conn.authState.creds;
        const id = creds && creds.myAppStateKeyId;
        if (!id) return false;
        const got = await conn.authState.keys.get('app-state-sync-key', [id]);
        return !!(got && got[id]);
    } catch (_) { return false; }
}

// v20: masked stage logging — panel logs mein bhi (global hook main.js se),
// taake agli failure panel se parhi ja sake. Number/key kabhi poora nahi.
const clearMaskJid = (jid) => {
    const s = String(jid || '');
    const [user, server] = s.split('@');
    const digits = user.replace(/[^0-9]/g, '');
    const masked = digits.length > 4 ? digits.slice(0, 2) + '••••' + digits.slice(-2) : '••••';
    return masked + (server ? '@' + server : '');
};
function clearLog(stage, detail) {
    const line = '[clear] stage=' + stage + (detail ? ' ' + detail : '');
    console.log(line);
    try { if (typeof global.__ashuPanelLog === 'function') global.__ashuPanelLog('info', line); } catch (_) {}
}

// v20: asal key recovery — phone ko APP_STATE_SYNC_KEY_REQUEST peer message
// bhejo (whatsmeow wala tareeqa). Pehle sirf fetchMessageHistory trigger tha,
// jo key share ki guarantee nahi deta — is liye key missing rehti thi aur
// har .clear C2 par girta tha. Baileys ke sendPeerDataOperationMessage mein
// khud TODO hai ke yehi peer message app-state key resync ke liye chahiye.
async function clearRequestKey(conn) {
    const creds = conn.authState && conn.authState.creds;
    const id = creds && creds.myAppStateKeyId;
    const meId = creds && creds.me && creds.me.id;
    if (!id || !meId || typeof conn.relayMessage !== 'function') {
        clearLog('key-request-skip', 'hasKeyId=' + !!id + ' hasMe=' + !!meId);
        return false;
    }
    let type = 7; // ProtocolMessage.Type.APP_STATE_SYNC_KEY_REQUEST
    try {
        const { proto } = require('@whiskeysockets/baileys');
        type = proto.Message.ProtocolMessage.Type.APP_STATE_SYNC_KEY_REQUEST;
    } catch (_) {}
    const meJid = String(meId).split(':')[0] + '@s.whatsapp.net';
    await conn.relayMessage(meJid, {
        protocolMessage: {
            type,
            appStateSyncKeyRequest: { keyIds: [{ keyId: Buffer.from(id, 'base64') }] }
        }
    }, {
        additionalAttributes: { category: 'peer', push_priority: 'high_force' },
        additionalNodes: [{ tag: 'meta', attrs: { appdata: 'default' } }]
    });
    clearLog('key-request-sent', 'to=' + clearMaskJid(meJid));
    return true;
}

async function clearEnsureKey(conn, mek) {
    if (await clearKeyPresent(conn)) { clearLog('key-present'); return true; }
    clearLog('key-missing', 'phone se key mangwa raha hoon');
    try { await clearRequestKey(conn); }
    catch (e) { clearLog('key-request-fail', 'err=' + String((e && e.message) || e).slice(0, 120)); }
    try {
        if (typeof conn.fetchMessageHistory === 'function') {
            await conn.fetchMessageHistory(1, mek.key, clearTs(mek.messageTimestamp) * 1000);
        }
    } catch (e) { clearLog('history-trigger-fail', 'err=' + String((e && e.message) || e).slice(0, 120)); }
    // Key share aane par creds.update aata hai, magar wahi id dobara share
    // ho to update mein myAppStateKeyId na bhi aaye — is liye poll karo.
    // 45s tak, beech mein ek dafa key request dobara.
    const deadline = Date.now() + 45000;
    let resent = false;
    while (Date.now() < deadline) {
        await new Promise(r => setTimeout(r, 2000));
        if (await clearKeyPresent(conn)) { clearLog('key-arrived'); return true; }
        if (!resent && Date.now() > deadline - 25000) {
            resent = true;
            try { await clearRequestKey(conn); } catch (_) {}
        }
    }
    clearLog('key-still-missing', '45s intezaar ke baad bhi key nahi mili');
    return false;
}

async function clearResetSyncState(conn) {
    // Drifted regular_high state saaf karo taake agli sync snapshot laye.
    try {
        await conn.authState.keys.set({ 'app-state-sync-version': { regular_high: null } });
        clearLog('sync-state-reset');
    } catch (e) { clearLog('sync-state-reset-fail', 'err=' + String((e && e.message) || e).slice(0, 120)); }
    if (typeof conn.resyncAppState === 'function') {
        try { await conn.resyncAppState(['regular_high'], false); } catch (_) {}
    }
}

cmd({
    pattern: 'clear',
    alias: ['clearchat', 'chatclear', 'clearall'],
    desc: 'Isi chat ki saari chat clear karo',
    category: 'tools',
    react: '🧹',
    use: '.clear',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const from = ctx.from || m.chat;
    const jid = (mek.key && mek.key.remoteJid) || from;
    try {
        if (!ctx.isOwner && !mek.key.fromMe) return ctx.reply('🔒 Ye command sirf bot owner ke liye hai.');
        if (typeof conn.chatModify !== 'function') return ctx.reply('❌ Chat clear nahi ho payi (C0), dobara try karo.');
        if (!jid || jid === 'status@broadcast' || String(jid).endsWith('@newsletter')) {
            return ctx.reply('❌ Is chat mein *.clear* nahi chalta.');
        }
        // DM ke dono JID forms (lid + phone) — phone jis se chat key
        // karta hai wahi patch lagega. Group mein sirf ek form hai.
        const forms = [jid];
        const alt = mek.key && mek.key.remoteJidAlt;
        if (alt && alt !== jid && !String(jid).endsWith('@g.us')) forms.push(alt);
        if (from && from !== jid && !forms.includes(from) && !String(jid).endsWith('@g.us')) forms.push(from);

        // v19: pehle app-state key pakki karo (missing ho to phone se
        // key-share trigger), phir regular_high resync — key ke baghair
        // resync/patch dono 409 dete hain.
        clearLog('start', 'jid=' + clearMaskJid(jid) + ' forms=' + forms.length);
        const keyOk = await clearEnsureKey(conn, mek);
        if (typeof conn.resyncAppState === 'function') {
            try { await conn.resyncAppState(['regular_high'], false); clearLog('resync-done', 'keyOk=' + keyOk); }
            catch (e) { clearLog('resync-fail', 'err=' + String((e && e.message) || e).slice(0, 120)); }
        }

        const patchOnce = async (target) => {
            const { range, hasRecv } = clearRange(conn, mek, target, forms);
            if (!range.length) throw new Error('no last message for clear range');
            clearLog('patch-try', 'jid=' + clearMaskJid(target) + ' range=' + range.length +
                ' hasRecv=' + hasRecv + ' headTs=' + range[0].messageTimestamp +
                ' tailTs=' + range[range.length - 1].messageTimestamp);
            let timer;
            try {
                await Promise.race([
                    conn.chatModify({ clear: true, lastMessages: range }, target),
                    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('clear timeout')), 45000); })
                ]);
            } finally { clearTimeout(timer); }
            clearLog('patch-ok', 'jid=' + clearMaskJid(target) + ' range=' + range.length);
        };

        let lastErr = null, okCount = 0;
        for (const target of forms) {
            try { await patchOnce(target); okCount++; }
            catch (e) {
                lastErr = e;
                clearLog('patch-fail', 'jid=' + clearMaskJid(target) + ' status=' + ((e && (e.output && e.output.statusCode || e.statusCode)) || '?') +
                    ' err=' + String((e && e.message) || e).slice(0, 140));
                // 409/conflict = app-state version drift: resync karke ek retry
                if (/409|conflict|not synchronized|app state key|missing/i.test(String((e && e.message) || e))) {
                    try {
                        await clearEnsureKey(conn, mek);
                        await clearResetSyncState(conn);
                        await patchOnce(target);
                        okCount++; lastErr = null;
                    } catch (e2) { lastErr = e2; }
                }
            }
        }
        if (!okCount) {
            // v19: one-by-one delete-for-everyone fallback KHATAM (user ko
            // wahi nazar aata tha aur pasand nahi tha). Asal Clear Chat
            // sirf clearChat patch hai — na lage to saaf wajah batao.
            const keyStillMissing = !(await clearKeyPresent(conn));
            clearLog('failed', 'jid=' + clearMaskJid(jid) + ' keyOk=' + keyOk + ' keyMissing=' + keyStillMissing +
                ' err=' + String((lastErr && lastErr.message) || lastErr || '').slice(0, 160));
            if (keyStillMissing) {
                return ctx.reply('❌ Chat clear nahi ho payi — WhatsApp sync key phone se nahi mili. Phone online rakho, WhatsApp khula rakho, phir 1 minute baad dobara *.clear* likho. Agar phir bhi yehi aaye to ek dafa dobara pair karna parega — pairing ke waqt phone key bhej deta hai, us ke baad ye masla nahi aayega.');
            }
            throw lastErr || new Error('clear failed');
        }
        // Koi success message nahi — chat khali hona hi saboot hai.
    } catch (e) {
        const msg = String((e && e.message) || e);
        const code = /app state key/i.test(msg) ? 'C1'
            : /not synchronized|409|conflict/i.test(msg) ? 'C2'
            : /timeout/i.test(msg) ? 'C3'
            : /connection closed/i.test(msg) ? 'C4' : 'C9';
        clearLog('error', 'code=' + code + ' jid=' + clearMaskJid(jid) + ' err=' + msg.slice(0, 160));
        try { await ctx.reply('❌ Chat clear nahi ho payi (' + code + '), dobara try karo.'); } catch (_) {}
    }
});

// ---- .menu / .cmdlist / .cmenu — SAB SE AKHIR mein register ----
// zzzz- naam ki wajah se ye file har plugin (carousel-menu, allmenu,
// zzz-ported-commands-loader) ke BAAD load hoti hai, aur registry mein
// duplicate pattern ka latest handler jeet-ta hai. Is liye purani koi
// bhi menu copy repo mein reh jaye, .menu yahi chalega:
// bas 2 messages — banner+cmdlist caption, phir View Channel button.
const menuHandler = async (conn, mek, m, ctx) => {
    try {
        // Lazy require: lib/menu load fail ho to bhi baqi commands register rahen,
        // aur error reply mein asal wajah nazar aaye.
        const menuLib = require('../lib/menu');
        await menuLib.sendMenu(conn, mek, ctx.from || m.chat, {});
    } catch (e) {
        console.error('[MENU-FINAL]', e && e.message);
        try { await ctx.reply('❌ Menu error: ' + e.message); } catch (_) {}
    }
};
cmd({
    pattern: 'menu',
    alias: ['m', 'help', 'allmenu', 'fullmenu', 'commandlist'],
    desc: 'Bot menu (banner + saari commands ek hi message mein, View Channel list ke neeche)',
    category: 'system',
    react: '⚡',
    use: '.menu',
    filename: __filename
}, menuHandler);
cmd({
    pattern: 'cmdlist',
    alias: ['commands', 'allcmds', 'listcmds'],
    desc: 'Saari commands ek hi list mein',
    category: 'system',
    react: '📋',
    use: '.cmdlist',
    filename: __filename
}, menuHandler);
cmd({
    pattern: 'cmenu',
    alias: ['swipemenu', 'cardmenu', 'cmenu1'],
    desc: 'Bot menu (banner + saari commands ek hi message mein, View Channel list ke neeche)',
    category: 'system',
    react: '📜',
    use: '.cmenu',
    filename: __filename
}, menuHandler);

// ---- .img — ported loader ke baad bhi yahi final handler ----
// Asal search ported-commands/media/img.js mein hai (sahi-title wali).
// Yahan sirf dobara register karte hain taake koi purani .img copy
// isay override na kar sake.
cmd({
    pattern: 'img',
    alias: ['googleimage', 'image', 'imagesearch'],
    desc: 'Search ke lehaz se sahi photos (8 tak)',
    category: 'download',
    react: '🖼️',
    use: '.img <search term>',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const from = ctx.from || m.chat;
    const extra = {
        from,
        sender: ctx.sender,
        isGroup: ctx.isGroup,
        groupMetadata: ctx.groupMetadata,
        isOwner: ctx.isOwner,
        isSudo: ctx.isOwner,
        isAdmin: ctx.isAdmins,
        isBotAdmin: ctx.isBotAdmins,
        isMod: ctx.isOwner,
        reply: ctx.reply,
        react: (emoji) => conn.sendMessage(from, { react: { text: emoji, key: mek.key } }),
    };
    const imgCmd = require('../ported-commands/media/img');
    await imgCmd.execute(conn, mek, ctx.args || [], extra);
});

// ---- .ashufix — deployment proof ----
// Ye jawab aaye to naya code live hai. Jawab na aaye to Railway par
// purani deployment chal rahi hai (build fail ya galat service/repo).
cmd({
    pattern: 'ashufix',
    alias: ['fixcheck'],
    desc: 'Check karo naya fix live hai ya nahi',
    category: 'system',
    react: '✅',
    use: '.ashufix',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    await ctx.reply('✅ Ashu fix v10 live hai — menu ab sirf naye channel se forward hoga, View Channel bhi naya channel kholega.');
});


// ---- .jid — channel/group/user/chat JID ----
// v8 root-cause fix (live: ".jid se newsletter wali aaye na, ye
// s.whatsapp.net wali aa rahi hai"): v7 handler link ko parse hi nahi
// karta tha — ctx.q ignore karke seedha chat ka JID de deta tha.
// Ab pehle link: channel link -> 120363...@newsletter, group invite
// link -> ...@g.us. Link diya ho to chat JID kabhi fallback nahi.
// Channel resolve Ahmad bot (pollvoter) wala proven tareeqa hai:
// Ashu Android identity par newsletterMetadata('invite') ka mex jawab
// argo binary aata hai (JSON nahi) aur Ashu ke patch-baileys mein
// mex-nonjson preview patch bhi nahi, is liye:
//  1) raw w:mex metadata query, poora jawab scan — argo mein bhi
//     channel JID plaintext hota hai (120363 + 12 digit @newsletter)
//  2) newsletterMetadata('invite') + error payload scan
//  3) whatsapp.com/channel/<code> page fetch scan
// Resolve shuda JID memory cache mein yaad rehta hai.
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

cmd({
    pattern: 'jid',
    alias: ['getjid', 'chatid', 'groupid'],
    desc: 'Channel / Group / User / Chat ka JID nikalo',
    category: 'tools',
    react: '🆔',
    use: '.jid <channel/group link>  |  reply/mention karke .jid  |  .jid',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const from = ctx.from || m.chat;
    try {
        let jid = null, label = 'Chat';
        const input = String(ctx.q || (ctx.args || []).join(' ') || ctx.text || '').trim();
        const quotedText = String((m.quoted && (m.quoted.text || m.quoted.body)) || '');
        const hay = input || quotedText;
        const chLink = hay.match(/(?:https?:\/\/)?(?:www\.)?whatsapp\.com\/channel\/([A-Za-z0-9_-]+)/i);
        const gcLink = hay.match(/(?:https?:\/\/)?chat\.whatsapp\.com\/(?:invite\/)?([A-Za-z0-9_-]+)/i);
        const rawNl = hay.match(JID_NL_RE) || hay.match(/\b(120363\d{12})\b/);
        const rawJid = hay.match(/\b(\d{5,}@(g\.us|s\.whatsapp\.net|lid))\b/);

        if (chLink) {
            const r = await resolveChannelJid(conn, chLink[1]);
            if (!r.jid) return ctx.reply('❌ Channel link se newsletter JID nahi mil saka (J1). Link check karke dobara try karo.');
            jid = r.jid; label = 'Channel';
        } else if (gcLink) {
            if (typeof conn.groupGetInviteInfo !== 'function') return ctx.reply('❌ Group link lookup is version mein nahi hai (J2).');
            const meta = await jidTimeout(conn.groupGetInviteInfo(gcLink[1]), 10000).catch(() => null);
            jid = meta && meta.id;
            if (!jid) return ctx.reply('❌ Group invite link se JID nahi mil saka (J2). Link expired ho sakta hai.');
            label = 'Group';
        } else if (rawNl) {
            jid = rawNl[1] + '@newsletter'; label = 'Channel';
        } else if (rawJid) {
            jid = rawJid[1]; label = jid.endsWith('@g.us') ? 'Group' : 'User';
        } else {
            const ci = ctxInfo(mek);
            const mentioned = (ctx.mentionedJid && ctx.mentionedJid[0]) || (ci && ci.mentionedJid && ci.mentionedJid[0]);
            // Channel post par reply/forward ho to contextInfo mein
            // asal newsletter JID hota hai — wahi do.
            const ciRemote = ci && ci.remoteJid;
            if (mentioned) { jid = mentioned; label = 'User (mention)'; }
            else if (ciRemote && String(ciRemote).endsWith('@newsletter')) { jid = ciRemote; label = 'Channel (quoted post)'; }
            else if (m.quoted && (m.quoted.sender || m.quoted.participant)) {
                jid = m.quoted.sender || m.quoted.participant; label = 'User (quoted message)';
            } else if (ci && ci.participant) { jid = ci.participant; label = 'User (quoted message)'; }
            else {
                jid = from;
                label = String(from).endsWith('@newsletter') ? 'Channel' : ctx.isGroup ? 'Group' : 'User';
            }
            // @lid wala chat-id nahi, asal phone JID do (alt maujood ho to)
            if (jid && String(jid).endsWith('@lid')) {
                const alt = (mek.key && (mek.key.participantAlt || mek.key.remoteJidAlt)) ||
                    (m.quoted && (m.quoted.senderAlt || m.quoted.participantAlt));
                if (alt && String(alt).endsWith('@s.whatsapp.net')) jid = alt;
            }
        }
        await conn.sendMessage(from, { text: `🆔 *JID* (${label})\n\n\`\`\`${jid}\`\`\`\n\n_Neeche wale button se sirf JID copy ho jayega._` }, { quoted: mek });
        await require('../lib/jid-copy').sendJidCopyButton(conn, from, mek, jid);
    } catch (e) {
        console.error('[JID]', e && e.message);
        await ctx.reply('❌ JID nikalne mein error: ' + e.message);
    }
});

// ---- .chat — AI chat (free APIs, koi hardcoded key nahi) ----
// Purana .chat plugins/ai.js mein .ai ka alias tha aur Pollinations ko
// model=openai/mistral bhejta tha — wo models Classic API se hat gaye
// (400 Invalid model), baqi fallback APIs (vreden/dreaded/ryzendesu)
// bhi dead hain, is liye .chat bilkul jawab nahi deta tha.
// Nayi chain (2026-12-16 live test): siputzx metaai -> pollinations
// (bina model param) -> princetech (sirf PRINCE_API_KEY env ho to)
// -> AI_API_URLS env wali apni APIs.
const CHAT_BAD = /free limit reached|legacy text api|being sunset|IMPORTANT NOTICE|route not found|invalid model|rate limit|<html|cloudflare|just a moment/i;
const chatClean = (t) => String(t || '').replace(/\r/g, '').trim();
const chatOk = (t) => { t = chatClean(t); return t.length > 1 && !CHAT_BAD.test(t.slice(0, 600)) ? t : null; };

async function chatFetch(url, ms) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), ms);
    try {
        const r = await fetch(url, { signal: ctl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (ASHU-MD)' } });
        const text = await r.text();
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return text;
    } finally { clearTimeout(timer); }
}

async function askChat(question) {
    const prompt = 'You are a helpful friendly assistant inside a WhatsApp bot. Reply in the same language/script the user writes in (Roman Urdu ka jawab Roman Urdu mein). Keep the answer clear and not too long.\n\nUser: ' + question;
    const q = encodeURIComponent(prompt.slice(0, 1500));
    const attempts = [
        ['metaai', async () => {
            const t = await chatFetch(`https://api.siputzx.my.id/api/ai/metaai?query=${q}`, 40000);
            let d; try { d = JSON.parse(t); } catch (_) { return chatOk(t); }
            return chatOk(d && (d.data || d.result || d.response));
        }],
        ['pollinations', async () => chatOk(await chatFetch(`https://text.pollinations.ai/${q}?private=true`, 35000))],
    ];
    if (process.env.PRINCE_API_KEY) {
        attempts.push(['princetech', async () => {
            const t = await chatFetch(`https://api.princetechn.com/api/ai/ai?apikey=${encodeURIComponent(process.env.PRINCE_API_KEY)}&q=${q}`, 30000);
            let d; try { d = JSON.parse(t); } catch (_) { return chatOk(t); }
            return chatOk(d && (d.result || d.data || d.response));
        }]);
    }
    for (const u of String(process.env.AI_API_URLS || '').split(',').map(s => s.trim()).filter(Boolean)) {
        attempts.push(['custom', async () => {
            const t = await chatFetch(u.replace('{q}', q), 30000);
            let d; try { d = JSON.parse(t); } catch (_) { return chatOk(t); }
            return chatOk(d && (d.result || d.data || d.response || d.text || d.answer));
        }]);
    }
    const errors = [];
    for (const [name, fn] of attempts) {
        try { const t = await fn(); if (t) return t; errors.push(name + ': empty'); }
        catch (e) { errors.push(name + ': ' + String((e && e.message) || e).slice(0, 60)); }
    }
    const err = new Error('AI APIs jawab nahi de rahi');
    err.details = errors;
    throw err;
}

cmd({
    pattern: 'chat',
    alias: ['aichat'],
    desc: 'AI se chat karo (free)',
    category: 'ai',
    react: '💬',
    use: '.chat <message>',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const from = ctx.from || m.chat;
    let question = (ctx.args || []).join(' ').trim();
    if (!question && m.quoted && m.quoted.text) question = String(m.quoted.text).trim();
    if (!question) return ctx.reply('💬 *AI CHAT*\n\nUsage: `.chat <message>`\nMisal: `.chat Pakistan ka capital kya hai?`');
    try { await conn.sendMessage(from, { react: { text: '⏳', key: mek.key } }); } catch (_) {}
    try {
        const answer = await askChat(question);
        try { await conn.sendMessage(from, { react: { text: '✅', key: mek.key } }); } catch (_) {}
        return ctx.reply(`💬 *AI*\n\n${String(answer).slice(0, 3500)}`);
    } catch (e) {
        console.error('[CHAT]', ((e && e.details) || [e && e.message]).join(' | '));
        return ctx.reply('❌ AI abhi jawab nahi de raha, thori der baad phir try karo.');
    }
});
