// plugins/autoreact-chat.js
// Chat / group messages par automatic random emoji reaction.
//   .autoreact on   -> chalu (random emoji)
//   .autoreact 💚   -> chalu, sirf 💚 react hoga (ek se zyada emoji de to un mein se random)
//   .autoreact off  -> band
//   .autoreact      -> abhi ki setting
// Alias: .autoreacts  .areact   (sirf owner)
// Setting data/autoreact.json mein save hoti hai (MongoDB ki zaroorat nahi).

const fs = require('fs');
const path = require('path');
const { cmd } = require('../arslan');

const FILE = path.join(__dirname, '..', 'data', 'autoreact.json');
const EMOJIS = ['❤️', '😍', '🔥', '👍', '😂', '🥰', '✨', '💯', '😎', '🤩', '🙏', '😊', '💖', '🎉'];
const COOLDOWN_MS = 4000;      // ek chat mein do reactions ke beech kam az kam itna waqt

function loadAll() {
    try { return JSON.parse(fs.readFileSync(FILE, 'utf8')) || {}; } catch (_) { return {}; }
}
function saveAll(all) {
    try {
        fs.mkdirSync(path.dirname(FILE), { recursive: true });
        fs.writeFileSync(FILE, JSON.stringify(all, null, 2));
        return true;
    } catch (e) { console.error('[AUTOREACT] save failed:', e.message); return false; }
}

const botKey = (conn) => String((conn.user && conn.user.id) || 'default').split(':')[0].split('@')[0];
// Setting: true = random emoji, { emojis: [...] } = bande ke apne emoji, false/ghaib = band
const getSetting = (conn) => loadAll()[botKey(conn)];
const isOn = (conn) => { const v = getSetting(conn); return v === true || !!(v && Array.isArray(v.emojis) && v.emojis.length); };
const customEmojis = (conn) => { const v = getSetting(conn); return (v && Array.isArray(v.emojis) && v.emojis.length) ? v.emojis : null; };
function setOn(conn, value) {
    const all = loadAll();
    all[botKey(conn)] = value;
    return saveAll(all);
}
function extractEmojis(text) {
    const out = [];
    try {
        const seg = new Intl.Segmenter('en', { granularity: 'grapheme' });
        for (const part of seg.segment(String(text || ''))) {
            if (/\p{Extended_Pictographic}/u.test(part.segment)) out.push(part.segment);
        }
    } catch (_) {
        for (const ch of String(text || '')) if (/\p{Extended_Pictographic}/u.test(ch)) out.push(ch);
    }
    return [...new Set(out)].slice(0, 10);
}

const lastReact = new Map();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const SKIP_TYPES = new Set(['reactionMessage', 'protocolMessage', 'senderKeyDistributionMessage', 'pollUpdateMessage', 'keepInChatMessage', 'buttonsMessage', 'listMessage', 'templateMessage', 'interactiveMessage']);

// Bot ke khud bheje hue messages yaad rakho, taake un par react na ho.
// Paired bande ke phone se bheje hue messages is list mein nahi hote,
// is liye un par bhi react hoga (dono taraf).
const botSentIds = new Map();
const wrappedConns = new WeakSet();
function trackBotSends(conn) {
    try {
        if (!conn || typeof conn.sendMessage !== 'function' || wrappedConns.has(conn)) return;
        wrappedConns.add(conn);
        const origSend = conn.sendMessage.bind(conn);
        conn.sendMessage = async (...args) => {
            try {
                // ID pehle se record karo, taake bot ke reply ka echo aate hi pehchan ho jaye
                const opts = (args[2] && typeof args[2] === 'object') ? args[2] : {};
                if (!opts.messageId) {
                    opts.messageId = '3EB0' + require('crypto').randomBytes(9).toString('hex').toUpperCase();
                }
                args[2] = opts;
                botSentIds.set(String(opts.messageId), Date.now());
                if (botSentIds.size > 1000) botSentIds.delete(botSentIds.keys().next().value);
            } catch (_) {}
            return origSend(...args);
        };
    } catch (_) {}
}

// main.js har aane wale message par ise bulata hai
async function maybeAutoReact(conn, mek, info = {}) {
    try {
        trackBotSends(conn);
        if (!isOn(conn)) return;
        const from = mek.key.remoteJid || '';
        if (!from || from === 'status@broadcast' || from.endsWith('@newsletter') || from.endsWith('@broadcast')) return;
        if (info.isCmd) return;                                         // commands par nahi
        if (mek.key.fromMe && botSentIds.has(String(mek.key.id || ''))) return; // bot ke apne replies par nahi
        const type = info.type || Object.keys(mek.message || {})[0];
        if (!type || SKIP_TYPES.has(type)) return;

        // Cooldown har bande ke liye alag, taake dono taraf ke messages par react ho
        const who = mek.key.fromMe ? 'me' : (mek.key.participant || from);
        const cdKey = `${from}|${who}`;
        const now = Date.now();
        if (now - (lastReact.get(cdKey) || 0) < COOLDOWN_MS) return;
        lastReact.set(cdKey, now);
        if (lastReact.size > 500) lastReact.delete(lastReact.keys().next().value);

        await sleep(700 + Math.floor(Math.random() * 1800));
        const pool = customEmojis(conn) || EMOJIS;
        const emoji = pool[Math.floor(Math.random() * pool.length)];
        await conn.sendMessage(from, { react: { text: emoji, key: mek.key } });
    } catch (e) {
        console.warn('[AUTOREACT]', e && e.message);
    }
}

cmd({
    pattern: 'autoreact',
    alias: ['autoreacts', 'areact'],
    desc: 'Har message par random emoji auto reaction on/off',
    category: 'settings',
    use: '.autoreact on | off | 💚',
    filename: __filename
}, async (conn, mek, m, { args, isCreator, reply }) => {
    if (!isCreator) return reply('*YEH COMMAND SIRF BOT OWNER KE LIYE HAI 😎*');
    const a0 = String(args[0] || '').toLowerCase();

    if (a0 === 'on' || a0 === 'true') {
        return setOn(conn, true) ? reply('✅ *AutoReact ON*\nAb dono taraf ke har message par random emoji react hoga.') : reply('❌ Setting save nahi hui.');
    }
    if (a0 === 'off' || a0 === 'false') {
        return setOn(conn, false) ? reply('✅ *AutoReact OFF*') : reply('❌ Setting save nahi hui.');
    }
    const emojis = extractEmojis(args.join(' '));
    if (emojis.length) {
        return setOn(conn, { emojis }) ? reply(`✅ *AutoReact ON* ${emojis.join(' ')}\nAb dono taraf ke har message par ${emojis.length === 1 ? 'yahi emoji' : 'in emoji mein se random'} react hoga.`) : reply('❌ Setting save nahi hui.');
    }
    const cur = customEmojis(conn);
    return reply(`*AUTOREACT:* ${isOn(conn) ? 'ON ✅' + (cur ? ' ' + cur.join(' ') : ' (random)') : 'OFF ❌'}\n\n\`.autoreact on\` — random emoji\n\`.autoreact 💚\` — apni marzi ka emoji\n\`.autoreact off\``);
});

module.exports = { maybeAutoReact };
