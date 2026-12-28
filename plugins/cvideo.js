// plugins/cvideo.js — .cvideo <channelJID> <song/video name>
// .csong ki tarah, lekin audio ki jagah VIDEO song channel mein share hota hai.
// Owner-only. Syntax: .cvideo <channelJID> <name>  ya sirf .cvideo <name>
// (JID na do to env CVIDEO_CHANNEL_JID / CSONG_CHANNEL_JID, warna main channel)
// Bari video ho to PIXEL/RESOLUTION wahi rehti hai (downscale nahi hota);
// sirf bitrate kam karke file chhoti ki jati hai taake channel mein upload
// ho jaye. Bohat lambi video mein quality thori kam ho sakti hai, pixel nahi.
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
const DOWNLOAD_BUDGET_MS = 300000;
const TARGET_BYTES = 28 * 1024 * 1024; // channel upload ke liye mehfooz size
const MAX_SECONDS = 45 * 60;
const running = new Set();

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
        } catch (_) {}
        return { url: query, title: 'YouTube Video', timestamp: 'Unknown', thumbnail: null };
    }
    const found = await withTimeout(mediaDl.searchYouTube(query), SEARCH_TIMEOUT_MS, 'SEARCH_TIMEOUT');
    return (found && found[0]) || null;
}

async function channelJid(conn) {
    const envJid = String(process.env.CVIDEO_CHANNEL_JID || process.env.CSONG_CHANNEL_JID || '').trim();
    if (/^120363\d{12}@newsletter$/.test(envJid)) return envJid;
    const code = inviteCodeFromLink(config.CHANNEL_LINK || config.FORCE_CHANNEL_1 || '');
    if (!code) return null;
    const r = await resolveChannelJid(conn, code);
    return (r && r.jid) || null;
}

// Ek encode koshish: resolution/pixel bilkul wahi, sirf bitrate target
// size ke hisaab se. scale filter jaan-boojh kar NAHI lagaya.
function encodeOnce(input, out, durationSec, targetBytes) {
    return new Promise((resolve) => {
        let ff = 'ffmpeg';
        try { ff = mediaDl.ffmpegLocation(); } catch (_) {}
        const dur = Math.max(10, durationSec || 180);
        const totalKbps = Math.floor(((targetBytes || TARGET_BYTES) * 8) / dur / 1000);
        const audioKbps = 96;
        const videoKbps = Math.max(100, totalKbps - audioKbps);
        const args = ['-hide_banner', '-y', '-i', input,
            '-map', '0:v:0', '-map', '0:a:0?',
            '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p',
            '-b:v', videoKbps + 'k', '-maxrate', videoKbps + 'k', '-bufsize', (videoKbps * 2) + 'k',
            '-c:a', 'aac', '-b:a', audioKbps + 'k', '-ac', '2',
            '-movflags', '+faststart', out];
        const p = spawn(ff, args, { stdio: 'ignore' });
        const timer = setTimeout(() => { try { p.kill('SIGKILL'); } catch (_) {} }, 8 * 60 * 1000);
        p.on('error', () => { clearTimeout(timer); resolve(null); });
        p.on('close', (code) => {
            clearTimeout(timer);
            if (code !== 0) return resolve(null);
            try {
                const buf = fs.readFileSync(out);
                resolve(buf.length > 5000 ? buf : null);
            } catch (_) { resolve(null); }
        });
    });
}

// Bari video ki file chhoti karo, pixel wahi: pehle 28MB target, na aaye
// to 18MB, phir 10MB target par bitrate aur kam. Jo pehle target ke andar
// aa jaye wohi bhejo; sab fail hon to sab se chhoti file wali.
async function shrinkForChannel(buffer, durationSec) {
    if (buffer.length <= TARGET_BYTES) return buffer;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cvideo-'));
    const input = path.join(dir, 'in.mp4');
    let smallest = null;
    try {
        fs.writeFileSync(input, buffer);
        for (const targetMB of [28, 18, 10]) {
            const out = path.join(dir, 'out' + targetMB + '.mp4');
            const buf = await encodeOnce(input, out, durationSec, targetMB * 1024 * 1024);
            if (!buf) continue;
            if (!smallest || buf.length < smallest.length) smallest = buf;
            if (buf.length <= TARGET_BYTES) return buf;
        }
        return smallest;
    } catch (_) {
        return smallest;
    } finally {
        try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
    }
}

cmd({
    pattern: 'cvideo',
    alias: ['channelvideo', 'chvideo'],
    desc: 'Video song search karke channel mein share karo (owner only)',
    category: 'download',
    ownerOnly: true,
    react: '🎬',
    use: '.cvideo <channelJID> <song name>',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const raw = String(ctx.q || ctx.text || '').trim();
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
            `🎬 *${BOT()} CHANNEL VIDEO*\n\n` +
            'Use: .cvideo <channelJID> <song name>\n' +
            'Example: .cvideo 120363xxxxxxxxxx@newsletter pasoori\n\n' +
            'Ya sirf: .cvideo pasoori\n' +
            '(phir video main channel mein share hogi)\n\n' +
            'Bari video ho to pixel wahi rakh kar file chhoti karke channel mein bhej di jayegi.'
        );
    }
    const guardKey = String(ctx.senderNumber || ctx.sender || ctx.from || '');
    if (running.has(guardKey)) return ctx.reply('⏳ Pehli .cvideo abhi chal rahi hai, us ke khatam hone ka intezaar karo.');
    running.add(guardKey);
    try {
        const jid = givenJid || await channelJid(conn);
        if (!jid) return ctx.reply('❌ Channel nahi mila. Command ke saath channel JID likho: .cvideo 120363xxxxxxxxxx@newsletter song name');

        const pre = /youtube\.com|youtu\.be/i.test(query) ? null : mediaDl.mediaCacheLookupQuery('video', query, 480);
        const vid = pre ? pre.video : await findVideo(query);
        if (!vid) return ctx.reply('❌ Video nahi mili. Naam theek likh kar dobara try karo.');
        if (vid.seconds && vid.seconds > MAX_SECONDS) return ctx.reply('❌ Video 45 minute se lambi hai. Chhoti video try karo.');

        await ctx.reply(`🎬 *${vid.title}*\n⬇️ Download karke channel mein bhej raha hoon… bari video hui to pixel wahi rakh kar file chhoti karke bhejungaa, thora waqt lagega.`);
        const dlRes = pre || await withTimeout(mediaDl.downloadVideo(vid.url, 480), DOWNLOAD_BUDGET_MS, 'DOWNLOAD_TIMEOUT');
        let buffer = dlRes.buffer;
        if (!buffer || buffer.length < 5000) return ctx.reply('❌ Video download nahi ho saki. Thori der baad dobara try karo.');
        if (buffer.length > mediaDl.MAX_BYTES) return ctx.reply('❌ Video bohat bari hai (100MB+), channel mein nahi ja sakti.');

        const durationSec = vid.seconds || dlRes.duration || 0;
        if (buffer.length > TARGET_BYTES) {
            await ctx.reply('🗜️ Video bari hai, pixel wahi rakh kar file chhoti kar raha hoon…').catch(() => {});
            const shrunk = await shrinkForChannel(buffer, durationSec);
            if (shrunk && shrunk.length < buffer.length) buffer = shrunk;
        }

        try {
            await conn.sendMessage(jid, { text: `🎬 ${vid.title}` }).catch(() => {});
            await conn.sendMessage(jid, {
                video: buffer,
                mimetype: 'video/mp4'
            });
        } catch (e) {
            console.error('[CVIDEO] channel send fail:', e.message);
            return ctx.reply('❌ Channel mein post fail ho gaya: ' + e.message + '\n💡 Check karo ke paired number us channel ka ADMIN/OWNER hai.');
        }
        if (!pre) { try { mediaDl.mediaCacheRememberQuery('video', query, vid, { buffer, ext: 'mp4' }, 480); } catch (_) {} }
        conn.sendMessage(ctx.from, { react: { text: '✅', key: mek.key } }).catch(() => {});
        return ctx.reply(`✅ Channel mein share ho gayi!\n\n🎬 ${vid.title}`);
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

console.log('[CVIDEO] .cvideo command loaded (owner-only, channel video share)');
