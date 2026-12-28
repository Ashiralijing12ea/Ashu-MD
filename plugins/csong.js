// plugins/csong.js — .csong <channelJID> <song name>
// .play ki tarah song search + audio download, lekin gana chat mein nahi —
// seedha WhatsApp channel (newsletter) mein share ho jata hai.
// Owner-only hai taake koi bhi channel par spam na kar sake.
// Syntax: .csong <channelJID> <song name>  (JID: 120363...@newsletter ya sirf digits)
// JID na do to env CSONG_CHANNEL_JID (purana CVIDEO_CHANNEL_JID bhi chalega), warna config.CHANNEL_LINK wala main channel.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const yts = require('yt-search');
const { cmd } = require('../arslan');
const config = require('../config');
const mediaDl = require('../lib/media-dl');
const { resolveChannelJid, inviteCodeFromLink } = require('../lib/chresolve');

const BOT = () => config.BOT_NAME || '᯽𝐀𝐒𝐇𝐔-𝐌𝐃᯽';
const SEARCH_TIMEOUT_MS = 15000;
const DOWNLOAD_BUDGET_MS = 180000;
const running = new Set(); // ek user ek waqt mein ek hi .csong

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
        return { url: query, title: 'YouTube Song', timestamp: 'Unknown', thumbnail: null };
    }
    const found = await withTimeout(mediaDl.searchYouTube(query), SEARCH_TIMEOUT_MS, 'SEARCH_TIMEOUT');
    return (found && found[0]) || null;
}

// Channel (newsletter) mein aam audio file (m4a/mp3, ptt:false) WhatsApp
// support nahi karta — post "Update WhatsApp" wali unsupported shakal mein
// aati hai. Channel mein sirf voice note (ogg opus, ptt:true) chalta hai,
// is liye gana pehle opus voice note mein badlo.
function toVoiceNote(buffer, ext) {
    return new Promise((resolve) => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'csong-'));
        const input = path.join(dir, 'in.' + (ext || 'mp3'));
        const out = path.join(dir, 'out.ogg');
        const done = (buf) => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {} resolve(buf); };
        try { fs.writeFileSync(input, buffer); } catch (_) { return done(null); }
        let ff = 'ffmpeg';
        try { ff = mediaDl.ffmpegLocation(); } catch (_) {}
        const p = spawn(ff, ['-hide_banner', '-y', '-i', input, '-vn', '-map', '0:a:0',
            '-c:a', 'libopus', '-b:a', '64k', '-ar', '48000', '-ac', '1', out], { stdio: 'ignore' });
        const timer = setTimeout(() => { try { p.kill('SIGKILL'); } catch (_) {} }, 5 * 60 * 1000);
        p.on('error', () => { clearTimeout(timer); done(null); });
        p.on('close', (code) => {
            clearTimeout(timer);
            if (code !== 0) return done(null);
            try { const buf = fs.readFileSync(out); done(buf.length > 5000 ? buf : null); }
            catch (_) { done(null); }
        });
    });
}

async function channelJid(conn) {
    const envJid = String(process.env.CSONG_CHANNEL_JID || process.env.CVIDEO_CHANNEL_JID || '').trim();
    if (/^120363\d{12}@newsletter$/.test(envJid)) return envJid;
    const code = inviteCodeFromLink(config.CHANNEL_LINK || config.FORCE_CHANNEL_1 || '');
    if (!code) return null;
    const r = await resolveChannelJid(conn, code);
    return (r && r.jid) || null;
}

cmd({
    pattern: 'csong',
    alias: ['channelsong', 'chsong'],
    desc: 'Song search karke channel mein share karo (owner only)',
    category: 'download',
    ownerOnly: true,
    react: '🎵',
    use: '.csong <channelJID> <song name>',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const raw = String(ctx.q || ctx.text || '').trim();
    // .csong <channelJID> <song name> — pehla word JID ho to wohi channel,
    // warna poora text song ka naam hai aur main channel istemal hoga.
    let givenJid = null;
    let query = raw;
    const first = raw.split(/\s+/)[0] || '';
    const jidMatch = first.match(/^(120363\d{12})(?:@newsletter)?$/i);
    if (jidMatch) {
        givenJid = jidMatch[1] + '@newsletter';
        query = raw.slice(first.length).trim();
    }
    if (!query) {
        return ctx.reply(
            `🎵 *${BOT()} CHANNEL SONG*\n\n` +
            'Use: .csong <channelJID> <song name>\n' +
            'Example: .csong 120363xxxxxxxxxx@newsletter pasoori\n\n' +
            'Ya sirf: .csong pasoori\n' +
            '(phir gana main channel mein share hoga)\n\n' +
            'Gana search hokar khud channel mein share ho jayega.'
        );
    }
    const guardKey = String(ctx.senderNumber || ctx.sender || ctx.from || '');
    if (running.has(guardKey)) return ctx.reply('⏳ Pehli .csong abhi chal rahi hai, us ke khatam hone ka intezaar karo.');
    running.add(guardKey);
    try {
        const jid = givenJid || await channelJid(conn);
        if (!jid) return ctx.reply('❌ Channel nahi mila. Command ke saath channel JID likho: .csong 120363xxxxxxxxxx@newsletter song name');

        const pre = /youtube\.com|youtu\.be/i.test(query) ? null : mediaDl.mediaCacheLookupQuery('audio', query);
        const vid = pre ? pre.video : await findVideo(query);
        if (!vid) return ctx.reply('❌ Gana nahi mila. Naam theek likh kar dobara try karo.');
        if (vid.seconds && vid.seconds > 20 * 60) return ctx.reply('❌ Gana 20 minute se lamba hai. Chhota gana try karo.');

        await ctx.reply(`🎵 *${vid.title}*\n⬇️ Download karke channel mein bhej raha hoon…`);
        const dlRes = pre || await withTimeout(mediaDl.downloadAudio(vid.url, { fallbackQuery: vid.title }), DOWNLOAD_BUDGET_MS, 'DOWNLOAD_TIMEOUT');
        const buffer = dlRes.buffer;
        if (!buffer || buffer.length < 5000) return ctx.reply('❌ Gana download nahi ho saka. Thori der baad dobara try karo.');
        if (buffer.length > mediaDl.MAX_BYTES) return ctx.reply('❌ Gana bohat bara hai (100MB+), channel mein nahi ja sakta.');
        const ext = String(dlRes.ext || 'mp3').toLowerCase().replace(/[^a-z0-9]/g, '') || 'mp3';
        const mimeMap = { mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac', opus: 'audio/ogg; codecs=opus', ogg: 'audio/ogg', webm: 'audio/webm', mkv: 'audio/mp4' };
        const finalTitle = String(vid.title || 'ASHU MD-Song').replace(/[\\/:*?"<>|]/g, '').slice(0, 100) || 'ASHU MD-Song';

        // Channel ke liye voice note shakal; naam pehle plain text mein
        // (audio par caption channel mein nahi chalta).
        const voice = await toVoiceNote(buffer, ext);
        try {
            if (voice) {
                await conn.sendMessage(jid, { text: `🎵 ${vid.title}` }).catch(() => {});
                await conn.sendMessage(jid, {
                    audio: voice,
                    mimetype: 'audio/ogg; codecs=opus',
                    ptt: true
                });
            } else {
                // ffmpeg fail — purana rasta aakhri koshish ke tor par
                console.error('[CSONG] voice-note convert fail, plain audio bhej raha hoon');
                await conn.sendMessage(jid, {
                    audio: buffer,
                    mimetype: mimeMap[ext] || 'audio/mpeg',
                    fileName: `${finalTitle}.${ext}`,
                    ptt: false
                });
            }
        } catch (e) {
            console.error('[CSONG] channel send fail:', e.message);
            return ctx.reply('❌ Channel mein post fail ho gaya: ' + e.message + '\n💡 Check karo ke paired number us channel ka ADMIN/OWNER hai.');
        }
        if (!pre) { try { mediaDl.mediaCacheRememberQuery('audio', query, vid, { buffer, ext }); } catch (_) {} }
        conn.sendMessage(ctx.from, { react: { text: '✅', key: mek.key } }).catch(() => {});
        return ctx.reply(`✅ Channel mein share ho gaya!\n\n🎵 ${vid.title}`);
    } catch (err) {
        console.error('[CSONG]', (err.details && err.details.join(' | ')) || err.message);
        if (err.message === 'SEARCH_TIMEOUT') return ctx.reply('❌ Search timeout — thori der baad dobara try karo.');
        if (err.message === 'DOWNLOAD_TIMEOUT') return ctx.reply('❌ Download timeout — thori der baad dobara try karo.');
        const why = typeof mediaDl.explainError === 'function' ? mediaDl.explainError(err) : '';
        return ctx.reply('❌ Gana channel mein nahi ja saka.' + (why ? '\n\n💡 ' + why : ' Thori der baad dobara try karo.'));
    } finally {
        running.delete(guardKey);
    }
});

console.log('[CSONG] .csong command loaded (owner-only, channel song share)');
