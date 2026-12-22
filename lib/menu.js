'use strict';

// lib/menu.js — Ashu-MD menu (NO carousel).
//   .menu / .cmdlist / .cmenu sab ek hi menu bhejte hain:
//     1) Ashu banner image (data/assets/banner.jpg) + VIP Ashu header caption
//     2) Ahmad-style command list text (BOT INFO / QUICK START / ALL COMMANDS
//        index + har category ka box) — commands SIRF Ashu registry se
//     3) message channel se FORWARD hokar aata hai (forwardedNewsletter
//        contextInfo) — client khud neeche View Channel dikhata hai,
//        caption mein plain link NAHI hota
//     4) menu ke saath menu song (data/menu-voice/menu.mp3) bhi aata hai,
//        usi forwarded context ke saath — taake View Channel sab se
//        neeche wale message par bhi saaf nazar aaye
//   Kul 2 messages: menu + song. Channel JID resolve na ho sake to
//   aakhir mein View Channel button fallback (plain link phir bhi nahi).
//   .profile -> requesting user ka profile card (buttons, carousel nahi)

const fs = require('fs');
const path = require('path');
const { commands } = require('../arslan');
const config = require('../config');
const { getBotPic } = require('./botpic');

const CATEGORY_ICONS = {
    main: '🏠', general: '🏠', settings: '⚙️', pair: '🔗', channel: '📢', sticker: '🏷️',
    owner: '👑', group: '👥', download: '📥', music: '🎵', anime: '🎌', fun: '🎮',
    games: '🎲', love: '💞', emotions: '😊', islamic: '🕌', tools: '🧰', utility: '🛠️',
    image: '🖼️', system: '💻', search: '🔎', misc: '📦', personal: '👤',
    textfx: '🔤', calc: '🧮', funzone: '🎉', extra: '✨', video: '🎬', prank: '😈', voice: '🎙️', voicechange: '🗣️', ai: '🤖', name: '✍️', videoedit: '🎞️', photoedit: '🖼️', audioedit: '🎧', kashmir: '🏔️'
};
const CATEGORY_ORDER = ['owner', 'voice', 'voicechange', 'kashmir', 'video', 'prank', 'group', 'ai', 'download', 'music', 'tools', 'sticker', 'videoedit', 'photoedit', 'audioedit',
    'fun', 'islamic', 'anime', 'name', 'games', 'love', 'emotions', 'main', 'general', 'settings', 'utility', 'image', 'system', 'search', 'misc', 'textfx', 'calc', 'funzone'];
const TOP_COMMANDS = ['song', 'video', 'play', 'tiktok', 'fb', 'ig', 'ytmp3', 'ai', 'sticker', 'vv', 'tts', 'bgmusicvoice', 'prank', 'ping', 'alive', 'owner', 'menu'];

const PREFIX = () => config.PREFIX || '.';
const botName = () => String(config.BOT_NAME || '᯽𝐀𝐒𝐇𝐔-𝐌𝐃᯽').trim();
// v10: menu ka channel HARDCODED naya wala hai. Config/env/panel cache
// mein purana channel reh jaye to bhi menu/View Channel purane par
// nahi jayega — sirf yehi invite code resolve hoga.
const MENU_CHANNEL_CODE = '0029Vb94bsCJpe8YZGxCXQ2F';
const MENU_CHANNEL_URL = 'https://whatsapp.com/channel/' + MENU_CHANNEL_CODE;
const channelUrl = () => MENU_CHANNEL_URL;
const youtubeUrl = () => config.YOUTUBE_LINK || 'https://www.youtube.com/@ashu-md-bot';
const tiktokUrl = () => config.TIKTOK_LINK || 'https://tiktok.com/@ashumd144';
const telegramUrl = () => config.TELEGRAM_LINK || 'https://t.me/ashumd14';
const footerText = (name) => `✦ Powered By ${name || botName()} ✦`;

const SC = { a: 'ᴀ', b: 'ʙ', c: 'ᴄ', d: 'ᴅ', e: 'ᴇ', f: 'ғ', g: 'ɢ', h: 'ʜ', i: 'ɪ', j: 'ᴊ', k: 'ᴋ', l: 'ʟ', m: 'ᴍ', n: 'ɴ', o: 'ᴏ', p: 'ᴘ', q: 'ǫ', r: 'ʀ', s: 's', t: 'ᴛ', u: 'ᴜ', v: 'ᴠ', w: 'ᴡ', x: 'x', y: 'ʏ', z: 'ᴢ' };
const smallCaps = (t) => String(t || '').split('').map(ch => SC[ch.toLowerCase()] || ch).join('');
const boldText = (t) => String(t || '').replace(/[A-Za-z]/g, ch => { const c = ch.charCodeAt(0); return String.fromCodePoint(c <= 90 ? 0x1D400 + (c - 65) : 0x1D41A + (c - 97)); });
const boldDigits = (t) => String(t == null ? '' : t).replace(/[0-9]/g, d => String.fromCodePoint(0x1D7CE + (d.charCodeAt(0) - 48)));
const num2 = (n) => String(n).padStart(2, '0');
const boxTop = (title) => `╭━━❮ ${title} ❯━━⬣`;
const boxBot = () => '╰━━━━━━━━━━━━━━━━━━⬣';
const ORNAMENT = '       ✦ ━━━━━━ ❖ ━━━━━━ ✦';
const vipmdLine = (p) => `┃ 💎 ${p || PREFIX()}${smallCaps('vipmd')} ⟫ ${smallCaps('vip link')} ✨`;

function uptimeText() {
    let s = Math.floor(process.uptime());
    const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60);
    s = s % 60;
    return `${d ? d + 'd ' : ''}${h}h ${m}m ${s}s`;
}

// Saari visible Ashu commands category ke hisaab se (registry se auto)
function groupCommands() {
    const grouped = {};
    const seen = new Set();
    let total = 0;
    for (const c of commands) {
        if (!c.pattern || c.dontAddCommandList || typeof c.function !== 'function' || /\s/.test(c.pattern)) continue;
        let cat = String(c.category || 'misc').toLowerCase();
        if (cat === 'downloader') cat = 'download';
        if (['download', 'islamic', 'anime', 'video', 'fun', 'music'].includes(cat) && /(video|vid$|vids$|drama|movie|film|cartoon|naat|clip|reel)/.test(c.pattern.toLowerCase())) cat = 'video';
        if (/prank/.test(c.pattern)) cat = 'prank';
        if (seen.has(c.pattern)) continue;
        seen.add(c.pattern);
        total++;
        (grouped[cat] = grouped[cat] || []).push(c.pattern);
    }
    const cats = [...CATEGORY_ORDER.filter(c => grouped[c]),
        ...Object.keys(grouped).filter(c => !CATEGORY_ORDER.includes(c)).sort()];
    return { grouped, cats, total };
}

// ---------- Ahmad-style full command list (sirf Ashu commands) ----------
function fullListMessages(maxLen, nameOverride) {
    maxLen = maxLen || 60000;
    const p = PREFIX();
    const { grouped, cats, total } = groupCommands();
    const bn = nameOverride || botName();
    const have = new Set(); cats.forEach(c => grouped[c].forEach(x => have.add(x)));
    const quick = TOP_COMMANDS.filter(x => have.has(x));
    const head = `✦━━━━━━━━━━━━━━━━━━━━✦\n      💎 *${boldText(bn)}* 💎\n     ✦ ${smallCaps('vip whatsapp bot')} ✦\n✦━━━━━━━━━━━━━━━━━━━━✦\n\n` +
        `${boxTop(`🤖 ${boldText('BOT INFO')}`)}\n` +
        `┃ 👑 ${smallCaps('owner')} ➜ ${config.OWNER_NAME || '-'}\n` +
        `┃ ⚡ ${smallCaps('prefix')} ➜ ${p}\n` +
        `┃ 📦 ${boldDigits(total)} ${smallCaps('commands')} · 📂 ${boldDigits(cats.length)} ${smallCaps('categories')}\n` +
        `┃ 🔰 ${p}menu · ${p}cmdlist · ${p}profile\n` +
        `${boxBot()}\n\n` +
        (quick.length ? `${boxTop(`⚡ ${boldText('QUICK START')}`)}\n${quick.map((x, i) => i % 4 === 0 ? quick.slice(i, i + 4).map(y => p + y).join('  ·  ') : null).filter(Boolean).map(r => `┃ ${r}`).join('\n')}\n${boxBot()}\n\n` : '') +
        `${boxTop(`📜 ${boldText('ALL COMMANDS')}`)}\n` +
        cats.map((c, i) => `┃ ${boldDigits(num2(i + 1))} · ${CATEGORY_ICONS[c] || '📌'} ${boldText(c.toUpperCase())} ⟨${boldDigits(grouped[c].length)}⟩`).join('\n') +
        `\n${boxBot()}`;
    const foot = `\n\n${ORNAMENT}\n${config.BOT_FOOTER || `©𝐏𝐨𝐰𝐞𝐫𝐝 𝐁𝐲 ${bn}`}`;
    const blocks = [];
    cats.forEach((cat, idx) => {
        const list = grouped[cat].slice().sort((a, b) => a.localeCompare(b));
        const top = boxTop(`${boldDigits(num2(idx + 1))} · ${CATEGORY_ICONS[cat] || '📌'} ${boldText(cat.toUpperCase())} · ${boldDigits(list.length)}`);
        const bottom = boxBot();
        const rows = list.map(x => `┃ ◈ ${p}${x}`);
        let cur = [];
        const flush = () => { if (cur.length) blocks.push(top + '\n' + cur.join('\n') + '\n' + bottom); cur = []; };
        let size = top.length + bottom.length + 2;
        for (const r of rows) {
            if (size + r.length + 1 > maxLen - 300) { flush(); size = top.length + bottom.length + 2; }
            cur.push(r); size += r.length + 1;
        }
        flush();
    });
    const out = [];
    let cur = head;
    for (const b of blocks) {
        if (cur.length + b.length + ORNAMENT.length + 4 > maxLen - foot.length) { out.push(cur.trimEnd()); cur = ''; }
        cur += (cur ? `\n\n${ORNAMENT}\n\n` : '\n\n') + b;
    }
    if (cur.trim()) out.push(cur.trimEnd());
    out[out.length - 1] += foot;
    return out;
}
const fullListText = () => fullListMessages(1e9).join('\n\n');

// ---------- Banner header caption ----------
function vipHeader(nameOverride) {
    const { cats, total } = groupCommands();
    const bn = nameOverride || botName();
    return `╔═══════◥◣◆◢◤═══════╗\n   ༺ 💎 *${boldText(bn)}* 💎 ༻\n╚═══════◢◤◆◥◣═══════╝\n` +
        `┃ 👑 ${smallCaps('owner')} ⟫ ${config.OWNER_NAME || '-'}\n` +
        `┃ ⚡ ${smallCaps('prefix')} ⟫ ${PREFIX()}  ·  🔐 ${smallCaps('mode')} ⟫ ${config.WORK_TYPE || 'public'}\n` +
        `┃ 📦 ${boldDigits(total)} ${smallCaps('commands')}  ·  📂 ${boldDigits(cats.length)} ${smallCaps('categories')}\n` +
        `┃ ⏱️ ${smallCaps('uptime')} ⟫ ${uptimeText()}\n` +
        `╰━━━━━━━⟡ ✦ ⟡━━━━━━━╯`;
}

// ---------- Native-flow buttons (biz node zaroori hai) ----------
function relayInteractive(conn, jid, msg) {
    return conn.relayMessage(jid, msg.message, {
        messageId: msg.key.id,
        additionalNodes: [{
            tag: 'biz', attrs: {},
            content: [{ tag: 'interactive', attrs: { type: 'native_flow', v: '1' },
                content: [{ tag: 'native_flow', attrs: { v: '9', name: 'mixed' } }] }]
        }]
    });
}
const quickReply = (text, id) => ({ name: 'quick_reply', buttonParamsJson: JSON.stringify({ display_text: text, id }) });
const urlButton = (text, url) => ({ name: 'cta_url', buttonParamsJson: JSON.stringify({ display_text: text, url, merchant_url: url }) });

async function sendButtons(conn, from, mek, body, buttons, footer) {
    const { proto, generateWAMessageFromContent } = require('@whiskeysockets/baileys');
    const IM = proto.Message.InteractiveMessage;
    const interactive = IM.create({
        header: IM.Header.fromObject({ title: '', subtitle: '', hasMediaAttachment: false }),
        body: IM.Body.create({ text: body }),
        footer: IM.Footer.create({ text: footer || footerText() }),
        nativeFlowMessage: IM.NativeFlowMessage.fromObject({ buttons })
    });
    const msg = generateWAMessageFromContent(from, {
        viewOnceMessage: { message: { messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 }, interactiveMessage: interactive } }
    }, { quoted: mek, userJid: conn.user && conn.user.id });
    await relayInteractive(conn, from, msg);
    return true;
}

// Menu ke neeche View Channel button; fail ho to plain text link.
async function sendChannelButton(conn, from, mek) {
    const url = channelUrl();
    try {
        await sendButtons(conn, from, mek,
            `📢 *${boldText(botName())} ${boldText('OFFICIAL CHANNEL')}*\n${smallCaps('updates aur nayi commands ke liye channel join karo')} 👇`,
            [urlButton('📢 VIEW CHANNEL', url)]);
        return true;
    } catch (e) {
        console.error('channel button error:', e && e.message);
        try { await conn.sendMessage(from, { text: `📢 *VIEW CHANNEL*\n${url}` }, { quoted: mek }); } catch (_) {}
        return false;
    }
}

// ---------- Profile (requesting user) ----------
const tz = () => config.TIME_ZONE || 'Asia/Karachi';
const timeText = () => { try { return new Date().toLocaleTimeString('en-US', { timeZone: tz(), hour: '2-digit', minute: '2-digit', hour12: true }) + ' · ' + new Date().toLocaleDateString('en-GB', { timeZone: tz() }); } catch (_) { return new Date().toLocaleTimeString(); } };
const withTimeout = (p, ms, label) => Promise.race([Promise.resolve(p), new Promise((_, rej) => setTimeout(() => rej(new Error((label || 'op') + ' timeout')), ms))]);

async function resolveBotName(conn) {
    try { const b = await withTimeout(require('./menubrand').get(conn), 1500, 'brand'); if (b && b.bot) return b.bot; } catch (_) {}
    return botName();
}

async function getProfile(conn, mek, ctx) {
    ctx = ctx || {};
    const sender = ctx.sender || (mek && mek.key && (mek.key.participant || mek.key.remoteJid)) || '';
    const number = String(ctx.senderNumber || sender).split('@')[0].split(':')[0].replace(/[^0-9]/g, '');
    const name = String(ctx.pushname || (mek && mek.pushName) || '').trim() || (number ? '+' + number : 'User');
    let role = 'Member', roleIcon = '👤';
    if (ctx.isOwner) { role = 'Owner'; roleIcon = '👑'; }
    else if (ctx.isGroup && ctx.isAdmins) { role = 'Group Admin'; roleIcon = '🛡️'; }
    const { total, cats } = groupCommands();
    return {
        sender, number, name, role, roleIcon,
        bot: await resolveBotName(conn),
        owner: String(config.OWNER_NAME || '-'),
        mode: String(config.WORK_TYPE || 'public'),
        prefix: PREFIX(), uptime: uptimeText(), total, categories: cats.length, time: timeText()
    };
}

function profileText(pr) {
    return `╔═══════◥◣◆◢◤═══════╗\n` +
        `   ༺ 👤 ${boldText('MY PROFILE')} 👤 ༻\n` +
        `╚═══════◢◤◆◥◣═══════╝\n` +
        `┃ ❖ ${smallCaps('name')}     ⟫ ${pr.name}\n` +
        `┃ ❖ ${smallCaps('number')}   ⟫ ${pr.number ? '+' + pr.number : '-'}\n` +
        `┃ ${pr.roleIcon} ${smallCaps('role')}     ⟫ ${pr.role}\n` +
        `┣━━━━ ⟡ ${boldText('BOT INFO')} ⟡ ━━━━\n` +
        `┃ 💎 ${smallCaps('bot')}      ⟫ ${pr.bot}\n` +
        `┃ 👑 ${smallCaps('owner')}    ⟫ ${pr.owner}\n` +
        `┃ 🔐 ${smallCaps('mode')}     ⟫ ${pr.mode}\n` +
        `┃ ⚡ ${smallCaps('prefix')}   ⟫ ${pr.prefix}\n` +
        `┃ 📦 ${smallCaps('commands')} ⟫ ${pr.total}\n` +
        `┃ ⏱️ ${smallCaps('uptime')}   ⟫ ${pr.uptime}\n` +
        `┃ 🕒 ${smallCaps('time')}     ⟫ ${pr.time}\n` +
        `╰━━━━━━━⟡ ✦ ⟡━━━━━━━╯`;
}

// Header photo cache (har menu par dobara upload slow tha)
const MEDIA_TTL_MS = 20 * 60 * 1000;
const mediaCache = new Map();
function getHeaderMedia(conn, prepareWAMessageMedia, timeoutMs) {
    const pic = getBotPic(conn) || {};
    let mtime = 0;
    try { if (pic.url && !/^https?:/i.test(pic.url)) mtime = fs.statSync(pic.url).mtimeMs; } catch (_) {}
    const key = `${String((conn.user && conn.user.id) || '').split(':')[0]}|${pic.url}|${mtime}`;
    const hit = mediaCache.get(key);
    if (hit && Date.now() - hit.at < MEDIA_TTL_MS) return hit.promise;
    const upload = Promise.race([
        prepareWAMessageMedia({ image: pic }, { upload: conn.waUploadToServer }).then(r => r.imageMessage),
        new Promise((_, rej) => setTimeout(() => rej(new Error('image upload timeout')), timeoutMs || 4000))
    ]);
    const entry = { at: Date.now(), promise: upload };
    mediaCache.set(key, entry);
    upload.catch(() => { if (mediaCache.get(key) === entry) mediaCache.delete(key); });
    if (mediaCache.size > 20) mediaCache.delete(mediaCache.keys().next().value);
    return upload;
}

const dpCache = new Map();
async function getProfileMedia(conn, prepareWAMessageMedia, sender) {
    try {
        if (!sender || typeof conn.profilePictureUrl !== 'function') return null;
        const hit = dpCache.get(sender);
        if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.media;
        const url = await withTimeout(conn.profilePictureUrl(sender, 'image'), 3000, 'dp url');
        if (!url) return null;
        const media = (await withTimeout(prepareWAMessageMedia({ image: { url } }, { upload: conn.waUploadToServer }), 6000, 'dp upload')).imageMessage;
        dpCache.set(sender, { at: Date.now(), media });
        if (dpCache.size > 50) dpCache.delete(dpCache.keys().next().value);
        return media;
    } catch (_) { return null; }
}

async function sendProfileCard(conn, mek, from, ctx) {
    const pr = await getProfile(conn, mek, ctx);
    const text = profileText(pr);
    if (!String(from).endsWith('@g.us')) {
        try {
            const { proto, prepareWAMessageMedia, generateWAMessageFromContent } = require('@whiskeysockets/baileys');
            const IM = proto.Message.InteractiveMessage;
            let media = await getProfileMedia(conn, prepareWAMessageMedia, pr.sender);
            if (!media) { try { media = await getHeaderMedia(conn, prepareWAMessageMedia); } catch (_) {} }
            const p = PREFIX();
            const buttons = [quickReply('📜 Menu', p + 'menu'), quickReply('📋 All Commands', p + 'cmdlist'), quickReply('💎 VIPMD', p + 'vipmd'),
                urlButton('📢 VIEW CHANNEL', channelUrl())];
            const interactive = IM.create({
                header: IM.Header.fromObject({ title: '', subtitle: '', hasMediaAttachment: !!media, ...(media ? { imageMessage: media } : {}) }),
                body: IM.Body.create({ text }),
                footer: IM.Footer.create({ text: footerText(pr.bot) }),
                nativeFlowMessage: IM.NativeFlowMessage.fromObject({ buttons })
            });
            const msg = generateWAMessageFromContent(from, { viewOnceMessage: { message: { messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 }, interactiveMessage: interactive } } }, { quoted: mek, userJid: conn.user && conn.user.id });
            await relayInteractive(conn, from, msg);
            return true;
        } catch (e) { console.error('profile card error:', e && e.message); }
    }
    await conn.sendMessage(from, { text: text + '\n' + footerText(pr.bot) }, { quoted: mek });
    return true;
}

// ---------- Owner card (number sirf env OWNER_NUMBER se; na ho to number nahi dikhta) ----------
function ownerNumberIntl() {
    const n = String((config.OWNER_NUMBERS && config.OWNER_NUMBERS[0]) || config.OWNER_NUMBER || '').replace(/[^0-9]/g, '');
    if (!n) return null;
    return n.startsWith('0') ? '92' + n.slice(1) : n;
}
const OWNER_GREETING = '𝐇𝐢 𝐀𝐬𝐡𝐢𝐫 𝐁𝐚𝐝𝐬𝐡𝐚𝐡 𝐒𝐢𝐫 👋✨\n𝐈 𝐜𝐨𝐧𝐭𝐚𝐜𝐭𝐞𝐝 𝐲𝐨𝐮 𝐟𝐫𝐨𝐦 𝐲𝐨𝐮𝐫 𝐖𝐡𝐚𝐭𝐬𝐀𝐩𝐩 𝐁𝐨𝐭 🤖';
function ownerLink(withText) {
    const n = ownerNumberIntl();
    if (!n) return null;
    return 'https://wa.me/' + n + (withText ? '?text=' + encodeURIComponent(OWNER_GREETING) : '');
}
const OWNER_LINKS = [
    { name: 'WHATSAPP CHANNEL', button: '📢 WhatsApp Channel', get url() { return channelUrl(); } },
    { name: 'YOUTUBE', button: '▶️ YouTube', get url() { return youtubeUrl(); } },
    { name: 'TIKTOK', button: '🎵 TikTok', get url() { return tiktokUrl(); } },
    { name: 'TELEGRAM', button: '✈️ Telegram', get url() { return telegramUrl(); } }
];
function ownerCardText() {
    const link = ownerLink();
    let t = `╔═══════◥◣◆◢◤═══════╗\n   ༺ 👑 ${boldText('OWNER')} 👑 ༻\n╚═══════◢◤◆◥◣═══════╝\n┃ ❖ ${config.OWNER_NAME || 'Owner'}\n┃ 💎 ${botName()}\n━━━━━━━━━━━━━━━━━━\n`;
    if (link) t += `💬 *WHATSAPP*\n+${ownerNumberIntl()}\n${link}\n\n`;
    t += OWNER_LINKS.map(l => `*${l.name}*\n${l.url}`).join('\n\n');
    t += `\n━━━━━━━━━━━━━━━━━━\n${footerText()}`;
    return t;
}
async function sendOwnerContact(conn, jid, quoted) {
    try {
        const n = ownerNumberIntl();
        if (!n) return false;
        const name = String(config.OWNER_NAME || 'Owner');
        const vcard = ['BEGIN:VCARD', 'VERSION:3.0', `N:;${name};;;`, `FN:${name}`, `ORG:${botName()};`, `TEL;type=CELL;type=VOICE;waid=${n}:+${n}`, 'END:VCARD'].join('\n');
        await conn.sendMessage(jid, { contacts: { displayName: name, contacts: [{ vcard }] } }, { quoted });
        return true;
    } catch (e) { console.error('owner contact error:', e && e.message); return false; }
}
async function sendOwnerCard(conn, jid, quoted) {
    try {
        const buttons = [];
        const link = ownerLink(true);
        if (link) buttons.push(urlButton('💬 Chat Owner', link));
        for (const l of OWNER_LINKS) buttons.push(urlButton(l.button, l.url));
        await sendButtons(conn, jid, quoted, ownerCardText(), buttons);
        return true;
    } catch (e) { console.error('owner card error:', e && e.message); return false; }
}

// Link card (vip-pack waghera): image header + text + link buttons
const LINK_BUTTONS = [
    { button: '📢 WHATSAPP CHANNEL', get url() { return channelUrl(); } },
    { button: '▶️ YOUTUBE', get url() { return youtubeUrl(); } },
    { button: '🎵 TIKTOK', get url() { return tiktokUrl(); } },
    { button: '✈️ TELEGRAM', get url() { return telegramUrl(); } }
];
async function sendLinkCard(conn, mek, from, body) {
    try {
        const { proto, prepareWAMessageMedia, generateWAMessageFromContent } = require('@whiskeysockets/baileys');
        const IM = proto.Message.InteractiveMessage;
        let header = IM.Header.fromObject({ title: '', subtitle: '', hasMediaAttachment: false });
        try { header = IM.Header.fromObject({ title: '', subtitle: '', hasMediaAttachment: true, imageMessage: await getHeaderMedia(conn, prepareWAMessageMedia) }); } catch (_) {}
        const buttons = LINK_BUTTONS.map(b => urlButton(b.button, b.url));
        const owner = ownerLink(false);
        if (owner) buttons.push(urlButton('💬 CHAT OWNER', owner));
        const interactive = IM.create({
            header, body: IM.Body.create({ text: body }), footer: IM.Footer.create({ text: footerText() }),
            nativeFlowMessage: IM.NativeFlowMessage.fromObject({ buttons })
        });
        const msg = generateWAMessageFromContent(from, { viewOnceMessage: { message: { messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 }, interactiveMessage: interactive } } }, { quoted: mek, userJid: conn.user && conn.user.id });
        await relayInteractive(conn, from, msg);
        return true;
    } catch (e) { console.error('link card error:', e && e.message); return false; }
}

async function buildTextMenu(conn, mek, ctx) {
    const p = PREFIX();
    const { grouped, cats } = groupCommands();
    const pr = await getProfile(conn, mek, ctx);
    let t = profileText(pr) + `\n\n📂 *${boldText('CATEGORIES')}*\n`;
    t += cats.map(c => `${CATEGORY_ICONS[c] || '📌'} ${p}menu ${c} ➜ ${grouped[c].length}`).join('\n');
    t += `\n\n📋 ${p}cmdlist ➜ ${smallCaps('all commands')}\n${footerText(pr.bot)}`;
    return t;
}

// ---------- THE MENU: banner + list + song, channel se forward hokar ----------
// Menu aur song dono forwardedNewsletterMessageInfo ke saath jate hain,
// taake WhatsApp client khud upar forwarded header aur neeche View
// Channel footer dikhaye. Caption mein plain channel link NAHI likhte.
// (v7 mein sirf menu tha: song gayab tha, aur channel JID resolve fail
// hone par contextInfo hi nahi lagta tha — is liye na View Channel aaya
// na song. v8: resolve ke saare sources + song wapas + button fallback.)
const MENU_IMAGE = () => process.env.MENU_IMAGE || path.join(__dirname, '..', 'data', 'assets', 'banner.jpg');
const MENU_SONG_DIR = path.join(__dirname, '..', 'data', 'menu-voice');
const MENU_SONG = () => process.env.MENU_SONG || path.join(MENU_SONG_DIR, 'menu.mp3');

// Channel invite code -> asli @newsletter JID (cache ke saath).
// v10 root-cause fix: pehle env CHANNEL_JID aur __ownChannelJids ka
// pehla JID bina check liye jata tha — Railway env / panel store mein
// purana channel tha, is liye config naya hone ke bawajood menu purane
// channel se forward hota raha. Ab SIRF naye invite code se resolve:
//   1) naye code par keyed caches (__chJidCache / __ashuChJidCache)
//   2) lib/chresolve raw mex/page scan, phir newsletterMetadata
// Env CHANNEL_JID aur __ownChannelJids menu ke liye istemal hi nahi.
// Shape wahi jo doosre bots istemal karte hain: forwardingScore 999,
// isForwarded true, forwardedNewsletterMessageInfo { newsletterJid
// (asli 120363...@newsletter), newsletterName, serverMessageId 143 }.
let resolvedChannel = null;
let channelFailedAt = 0;
function extractNewsletterJid(value) {
    try {
        if (!value) return null;
        let text;
        if (typeof value === 'string') text = value;
        else if (Buffer.isBuffer(value)) text = value.toString('latin1');
        else text = JSON.stringify(value);
        // Pehle poora JID, phir bare 120363... number (argo binary mein
        // '@newsletter' hissa alag tukre mein ho sakta hai)
        const full = text.match(/120363\d{12}@newsletter/);
        if (full) return full[0];
        const bare = text.match(/120363\d{12}(?!\d)/);
        return bare ? bare[0] + '@newsletter' : null;
    } catch (_) { return null; }
}
function channelInviteCode() {
    return MENU_CHANNEL_CODE;
}
function cachedChannelJid() {
    // Sirf naye invite code par keyed cache — purane channel ka JID
    // kisi cache/env/panel list mein ho to yahan kabhi nahi aayega.
    try {
        for (const cache of [global.__chJidCache, global.__ashuChJidCache]) {
            if (cache && typeof cache.get === 'function') {
                const jid = extractNewsletterJid(cache.get(MENU_CHANNEL_CODE) || '');
                if (jid) return { jid, source: 'code-cache' };
            }
        }
    } catch (_) {}
    return null;
}
async function getChannelInfo(conn, name) {
    if (resolvedChannel && resolvedChannel.code === MENU_CHANNEL_CODE) return resolvedChannel;
    resolvedChannel = null;
    const cached = cachedChannelJid();
    if (cached) {
        resolvedChannel = { jid: cached.jid, name: name || botName(), code: MENU_CHANNEL_CODE };
        console.log('[MENU] channel resolve source=' + cached.source);
        return resolvedChannel;
    }
    // Negative cache sirf 60s (v7 mein 10 minute tha — ek fail ke baad
    // dair tak har menu bina View Channel ke jata tha)
    if (channelFailedAt && Date.now() - channelFailedAt < 60 * 1000) return null;
    try {
        const code = channelInviteCode();
        // Robust resolver pehle (raw mex scan / page scan) — Android
        // argo jawab par bhi naye code ka asli JID milta hai.
        try {
            const r = await withTimeout(require('./chresolve').resolveChannelJid(conn, code), 20000, 'channel resolve');
            const jid = extractNewsletterJid((r && r.jid) || '');
            if (jid) {
                resolvedChannel = { jid, name: name || botName(), code: MENU_CHANNEL_CODE };
                console.log('[MENU] channel resolve source=chresolve code=' + code);
                return resolvedChannel;
            }
        } catch (_) {}
        if (code && conn && typeof conn.newsletterMetadata === 'function') {
            let lastErr = null;
            // reactor.js ki tarah 2 koshish; pehli menu par thoda waqt
            // lag sakta hai, us ke baad cache se foran
            for (let attempt = 0; attempt < 2 && !resolvedChannel; attempt++) {
                try {
                    const meta = await withTimeout(conn.newsletterMetadata('invite', code), 7000, 'channel lookup');
                    const jid = extractNewsletterJid((meta && (meta.id || meta.jid)) || '') ||
                        extractNewsletterJid(meta);
                    if (jid) {
                        const metaName = meta && (meta.name ||
                            (meta.thread_metadata && meta.thread_metadata.name && meta.thread_metadata.name.text));
                        resolvedChannel = { jid, name: metaName || name || botName(), code: MENU_CHANNEL_CODE };
                        console.log('[MENU] channel resolve source=mex');
                    }
                } catch (e) {
                    lastErr = e;
                    const jid = extractNewsletterJid(e && (e.message || e)) ||
                        extractNewsletterJid(e && e.data && e.data.preview) ||
                        extractNewsletterJid(e && e.output && e.output.payload) ||
                        extractNewsletterJid(e && e.data) ||
                        extractNewsletterJid(e && e.output);
                    if (jid) {
                        resolvedChannel = { jid, name: name || botName(), code: MENU_CHANNEL_CODE };
                        console.log('[MENU] channel resolve source=mex-argo-scan');
                    }
                }
            }
            if (resolvedChannel && resolvedChannel.code === MENU_CHANNEL_CODE) return resolvedChannel;
            if (lastErr) throw lastErr;
        }
    } catch (e) {
        console.error('[MENU] channel resolve fail:', e && e.message);
    }
    channelFailedAt = Date.now();
    return null;
}

// Menu song: data/menu-voice/menu.b64 (Ashu ki video se nikli audio, base64
// text mein rakhi hai taake GitHub par push ho sake) — pehli dafa decode
// karke tmp mein cache ho jati hai. MENU_SONG env set ho to wohi file;
// b64 na mile to purani menu.mp3 / folder ki pehli mp3 fallback.
let __menuSongCache = null;
function menuSongPath() {
    try {
        if (process.env.MENU_SONG && fs.existsSync(process.env.MENU_SONG)) return process.env.MENU_SONG;
        const b64Path = path.join(MENU_SONG_DIR, 'menu.b64');
        if (fs.existsSync(b64Path)) {
            const st = fs.statSync(b64Path);
            const cacheKey = st.size + ':' + Math.floor(st.mtimeMs);
            if (__menuSongCache && __menuSongCache.key === cacheKey && fs.existsSync(__menuSongCache.file)) {
                return __menuSongCache.file;
            }
            const buf = Buffer.from(fs.readFileSync(b64Path, 'utf8').replace(/\s+/g, ''), 'base64');
            if (buf.length > 10000) {
                const out = path.join(require('os').tmpdir(), 'ashu-menu-song.mp3');
                fs.writeFileSync(out, buf);
                __menuSongCache = { key: cacheKey, file: out };
                return out;
            }
        }
        const wanted = MENU_SONG();
        if (fs.existsSync(wanted)) return wanted;
        const files = fs.readdirSync(MENU_SONG_DIR).filter(f => /\.mp3$/i.test(f)).sort();
        if (files.length) return path.join(MENU_SONG_DIR, files[0]);
    } catch (e) { console.error('[MENU] menu song path error:', e && e.message); }
    return null;
}
async function sendMenuSong(conn, mek, from, contextInfo) {
    try {
        const song = menuSongPath();
        if (!song) { console.error('[MENU] menu song file nahi mili: data/menu-voice/menu.mp3'); return false; }
        // Simple song: koi channel-forward / contextInfo / quote nahi — seedha plain audio
        await conn.sendMessage(from,
            { audio: { url: song }, mimetype: 'audio/mpeg', ptt: false, __noFooter: true });
        return true;
    } catch (e) {
        console.error('[MENU] menu song error:', e && e.message);
        return false;
    }
}

async function sendMenu(conn, mek, from, opts = {}) {
    // 2 MESSAGES: 1) banner image + poori cmdlist caption, channel se
    // forward hokar (neeche View Channel client dikhata hai)
    //             2) menu song, usi forwarded context ke saath
    // Channel JID resolve na ho to aakhir mein View Channel button
    // fallback — plain link kabhi nahi.
    let name;
    try { name = await resolveBotName(conn); } catch (_) {}
    const caption = fullListMessages(60000, name).join('\n\n');
    // Caller (purani allmenu copy waghera) jo forwarded context de,
    // wo kabhi istemal nahi hoga — channel hamesha naye code se
    // dobara resolve hota hai, warna purana channel chipak jata hai.
    let contextInfo = { ...(opts.contextInfo || {}) };
    delete contextInfo.forwardedNewsletterMessageInfo;
    delete contextInfo.isForwarded;
    delete contextInfo.forwardingScore;
    if (!contextInfo.forwardedNewsletterMessageInfo) {
        const channel = await getChannelInfo(conn, name);
        if (channel) {
            const sender = mek && mek.key && (mek.key.participant || mek.key.remoteJid);
            contextInfo = {
                ...(contextInfo || {}),
                ...(sender && !String(sender).endsWith('@newsletter') ? { mentionedJid: [sender] } : {}),
                forwardingScore: 999,
                isForwarded: true,
                forwardedNewsletterMessageInfo: {
                    newsletterJid: channel.jid,
                    newsletterName: channel.name,
                    serverMessageId: 143
                }
            };
        }
    }
    const forwarded = !!(contextInfo && contextInfo.forwardedNewsletterMessageInfo);
    console.log('[MENU] send forwarded=' + forwarded +
        (forwarded ? ' jid=' + contextInfo.forwardedNewsletterMessageInfo.newsletterJid : ' (button fallback)'));
    try {
        await conn.sendMessage(from, { image: { url: MENU_IMAGE() }, caption, width: 1280, height: 720, contextInfo, __noFooter: true }, { quoted: mek });
    } catch (e) {
        console.error('menu banner error:', e && e.message);
        // Banner fail ho to list text mein, wahi forwarded context ke saath
        await conn.sendMessage(from, { text: caption, width: 1280, height: 720, contextInfo, __noFooter: true }, { quoted: mek });
    }
    // Menu song hamesha (opts.voice === false ho to hi skip)
    if (opts.voice !== false) await sendMenuSong(conn, mek, from, contextInfo);
    // Forwarded context na lag saka ho to neeche View Channel button,
    // taake user ko channel ka rasta har haal mein mile
    if (!forwarded) {
        try { await sendChannelButton(conn, from, mek); } catch (_) {}
    }
    return true;
}

async function sendCommandList(conn, from, quoted) {
    return sendMenu(conn, quoted, from, {});
}

module.exports = {
    vipmdLine, youtubeUrl, tiktokUrl, telegramUrl, channelUrl,
    sendMenu, sendChannelButton, sendLinkCard, fullListText, fullListMessages,
    fullListNamesMessages: fullListMessages, sendCommandList, sendProfileCard,
    getProfile, profileText, vipHeader, buildTextMenu, groupCommands,
    sendOwnerCard, sendOwnerContact, ownerCardText, OWNER_LINKS
};
