// plugins/cvideo.js — .cvideo <song/video name>
// .play ki tarah search + download, lekin video chat mein nahi —
// seedha WhatsApp channel (newsletter) mein post ho jati hai.
// Owner-only hai taake koi bhi channel par spam na kar sake.
// Channel: env CVIDEO_CHANNEL_JID (120363...@newsletter) set ho to woh,
// warna config.CHANNEL_LINK wale main channel ka JID khud resolve hota hai.
const yts = require('yt-search');
const { cmd } = require('../arslan');
const config = require('../config');
const mediaDl = require('../lib/media-dl');
const { resolveChannelJid, inviteCodeFromLink } = require('../lib/chresolve');

const BOT = () => config.BOT_NAME || '᯽𝐀𝐒𝐇𝐔-𝐌𝐃᯽';
const SEARCH_TIMEOUT_MS = 15000;
const DOWNLOAD_BUDGET_MS = 180000;
const running = new Set(); // ek user ek waqt mein ek hi .cvideo

function withTimeout(promise, ms, label) {
    let timer;
    const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(label || 'TIMEOUT')), ms); });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function findVideo(query) {
    if (/youtube\.com|youtu\.be/i.test(query)) {
        try {
            const r = await withTimeout(yts(query), 4000, 'SEARCH_TIMEOUT');
            if (r?.videos?.[0]) return r.videos[0];
        } catch (_) { /* slow search — URL hi kaafi hai */ }
        return { url: query, title: 'YouTube Video', timestamp: 'Unknown', thumbnail: null };
    }
    const found = await withTimeout(mediaDl.searchYouTube(query), SEARCH_TIMEOUT_MS, 'SEARCH_TIMEOUT');
    return (found && found[0]) || null;
}

async function channelJid(conn) {
    const envJid = String(process.env.CVIDEO_CHANNEL_JID || '').trim();
    if (/^120363\d{12}@newsletter$/.test(envJid)) return envJid;
    const code = inviteCodeFromLink(config.CHANNEL_LINK || config.FORCE_CHANNEL_1 || '');
    if (!code) return null;
    const r = await resolveChannelJid(conn, code);
    return (r && r.jid) || null;
}

cmd({
    pattern: 'cvideo',
    alias: ['channelvideo', 'chvideo'],
    desc: 'Song/video search karke channel mein post karo (owner only)',
    category: 'download',
    ownerOnly: true,
    react: '📢',
    use: '.cvideo <song/video name>',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const query = String(ctx.q || ctx.text || '').trim();
    if (!query) {
        return ctx.reply(
            `📢 *${BOT()} CHANNEL VIDEO*\n\n` +
            'Use: .cvideo song name\n' +
            'Example: .cvideo pasoori\n\n' +
            'Video search hokar khud channel mein post ho jayegi.'
        );
    }
    const guardKey = String(ctx.senderNumber || ctx.sender || ctx.from || '');
    if (running.has(guardKey)) return ctx.reply('⏳ Pehli .cvideo abhi chal rahi hai, us ke khatam hone ka intezaar karo.');
    running.add(guardKey);
    try {
        const jid = await channelJid(conn);
        if (!jid) return ctx.reply('❌ Channel nahi mila. config mein CHANNEL_LINK check karo, ya Railway mein CVIDEO_CHANNEL_JID set karo.');

        const wantH = Math.min(1080, Math.max(144, Number(process.env.VIDEO_HEIGHT) || 480));
        const pre = /youtube\.com|youtu\.be/i.test(query) ? null : mediaDl.mediaCacheLookupQuery('video', query, wantH);
        const vid = pre ? pre.video : await findVideo(query);
        if (!vid) return ctx.reply('❌ Video nahi mili. Naam theek likh kar dobara try karo.');
        if (vid.seconds && vid.seconds > 20 * 60) return ctx.reply('❌ Video 20 minute se lambi hai. Chhoti video try karo.');

        await ctx.reply(`📢 *${vid.title}*\n⬇️ Download karke channel mein bhej raha hoon…`);
        const dlRes = pre || await withTimeout(mediaDl.downloadVideo(vid.url, wantH), DOWNLOAD_BUDGET_MS, 'DOWNLOAD_TIMEOUT');
        const buffer = dlRes.buffer;
        if (!buffer || buffer.length < 5000) return ctx.reply('❌ Video download nahi ho saki. Thori der baad dobara try karo.');
        if (buffer.length > mediaDl.MAX_BYTES) return ctx.reply('❌ Video bohat bari hai (100MB+), channel mein nahi ja sakti.');

        const caption =
            `╭━━━〔 🎬 𝐕𝐈𝐃𝐄𝐎 〕━━━╮\n` +
            `┃ ${vid.title}\n` +
            `╰━━━━━━━━━━━━━━━━━━━━╯\n` +
            `📢 ${BOT()}`;
        try {
            await conn.sendMessage(jid, { video: buffer, mimetype: 'video/mp4', caption });
        } catch (e) {
            console.error('[CVIDEO] channel send fail:', e.message);
            return ctx.reply('❌ Channel mein post fail ho gaya: ' + e.message + '\n💡 Check karo ke paired number us channel ka ADMIN/OWNER hai.');
        }
        if (!pre) { try { mediaDl.mediaCacheRememberQuery('video', query, vid, { buffer, ext: 'mp4' }, wantH); } catch (_) {} }
        conn.sendMessage(ctx.from, { react: { text: '✅', key: mek.key } }).catch(() => {});
        return ctx.reply(`✅ Channel mein post ho gaya!\n\n🎬 ${vid.title}`);
    } catch (err) {
        console.error('[CVIDEO]', (err.details && err.details.join(' | ')) || err.message);
        if (err.message === 'SEARCH_TIMEOUT') return ctx.reply('❌ Search timeout — thori der baad dobara try karo.');
        if (err.message === 'DOWNLOAD_TIMEOUT') return ctx.reply('❌ Download timeout — thori der baad dobara try karo.');
        const why = typeof mediaDl.explainError === 'function' ? mediaDl.explainError(err) : '';
        return ctx.reply('❌ Video channel mein nahi ja saki.' + (why ? '\n\n💡 ' + why : ' Thori der baad dobara try karo.'));
    } finally {
        running.delete(guardKey);
    }
});

console.log('[CVIDEO] .cvideo command loaded (owner-only, channel post)');
