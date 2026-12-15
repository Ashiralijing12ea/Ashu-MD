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
    try {
        if (!ctx.isOwner && !mek.key.fromMe) return ctx.reply('🔒 Ye command sirf bot owner ke liye hai.');
        if (typeof conn.chatModify !== 'function') return ctx.reply('❌ Clear is version mein available nahi.');
        // Pehle confirmation, phir usi ko last message bana kar poori chat delete —
        // warna confirmation message chat ko dobara zinda kar deta.
        let last = { key: mek.key, messageTimestamp: mek.messageTimestamp || Math.floor(Date.now() / 1000) };
        try {
            const sent = await conn.sendMessage(from, { text: '🧹 Chat clear ho rahi hai…' });
            if (sent && sent.key) last = { key: sent.key, messageTimestamp: sent.messageTimestamp || Math.floor(Date.now() / 1000) };
        } catch (_) {}
        await conn.chatModify({ delete: true, lastMessages: [last] }, from);
    } catch (e) {
        console.error('[CLEAR]', e && e.message);
        try { await ctx.reply('❌ Chat clear nahi ho payi, dobara try karo.'); } catch (_) {}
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
    await ctx.reply('✅ Ashu fix v6 live hai — .menu, .del, .block, .unblock, .clear, .img, .jid, .chat naye walay hain.');
});


// ---- .jid — chat/group/user JID (reply/mention/chat) ----
cmd({
    pattern: 'jid',
    alias: ['getjid', 'chatid', 'groupid'],
    desc: 'Chat / Group / User ka JID nikalo',
    category: 'tools',
    react: '🆔',
    use: '.jid  |  reply/mention karke .jid',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const from = ctx.from || m.chat;
    try {
        let jid = null, label = 'Chat';
        const mentioned = (ctx.mentionedJid && ctx.mentionedJid[0]) ||
            (mek.message && mek.message.extendedTextMessage && mek.message.extendedTextMessage.contextInfo &&
             mek.message.extendedTextMessage.contextInfo.mentionedJid &&
             mek.message.extendedTextMessage.contextInfo.mentionedJid[0]);
        if (mentioned) { jid = mentioned; label = 'User (mention)'; }
        else if (m.quoted && (m.quoted.sender || m.quoted.participant)) {
            jid = m.quoted.sender || m.quoted.participant; label = 'User (quoted message)';
        } else { jid = from; label = ctx.isGroup ? 'This Group' : 'This Chat'; }
        await conn.sendMessage(from, { text: `🆔 *${label} JID*\n\n\`\`\`${jid}\`\`\`\n\n_Tap/long-press karke copy karo._` }, { quoted: mek });
    } catch (e) {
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
