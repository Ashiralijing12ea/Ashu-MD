// plugins/vstatus.js — .vstatus : video/photo ko reply karke apne WhatsApp STATUS par lagao
// Owner-only. .status naam alive-info ke liye pehle se hai, is liye ye .vstatus hai.
// Video 60 second se lambi ho to pehle 60 second; file bari ho to PIXEL wahi
// rakh kar sirf bitrate kam (downscale nahi).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { cmd } = require('../arslan');
const mediaDl = require('../lib/media-dl');

const MAX_SECONDS = 60;
const TARGET_BYTES = 15 * 1024 * 1024; // status upload ke liye mehfooz size

// Ek encode koshish: pehle 60s, resolution/pixel bilkul wahi (scale filter nahi),
// sirf bitrate target size ke hisaab se.
function encodeOnce(input, out, durationSec, targetBytes) {
    return new Promise((resolve) => {
        let ff = 'ffmpeg';
        try { ff = mediaDl.ffmpegLocation(); } catch (_) {}
        const dur = Math.max(5, Math.min(durationSec || MAX_SECONDS, MAX_SECONDS));
        const totalKbps = Math.floor(((targetBytes || TARGET_BYTES) * 8) / dur / 1000);
        const audioKbps = 96;
        const videoKbps = Math.max(100, totalKbps - audioKbps);
        const args = ['-hide_banner', '-y', '-i', input, '-t', String(MAX_SECONDS),
            '-map', '0:v:0', '-map', '0:a:0?',
            '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p',
            '-b:v', videoKbps + 'k', '-maxrate', videoKbps + 'k', '-bufsize', (videoKbps * 2) + 'k',
            '-c:a', 'aac', '-b:a', audioKbps + 'k', '-ac', '2',
            '-movflags', '+faststart', out];
        const p = spawn(ff, args, { stdio: 'ignore' });
        const timer = setTimeout(() => { try { p.kill('SIGKILL'); } catch (_) {} }, 5 * 60 * 1000);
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

// Lambi/bari video ko status ke qabil banao: 60s trim + bitrate kam, pixel wahi.
async function fitForStatus(buffer, durationSec) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vstatus-'));
    const input = path.join(dir, 'in.mp4');
    let smallest = null;
    try {
        fs.writeFileSync(input, buffer);
        for (const targetMB of [15, 10, 6]) {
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
    pattern: 'vstatus',
    desc: 'Video/photo ko reply karke apne WhatsApp status par lagao (owner only)',
    category: 'owner',
    ownerOnly: true,
    react: '📸',
    use: '.vstatus (video/photo ko reply karke) [caption]',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const quoted = m && m.quoted;
    const vidMsg = (quoted && quoted.videoMessage) || (mek.message && mek.message.videoMessage);
    const imgMsg = (quoted && quoted.imageMessage) || (mek.message && mek.message.imageMessage);
    if (!vidMsg && !imgMsg) {
        return ctx.reply('📸 *VSTATUS*\n\nVideo ya photo ko reply karke *.vstatus* likho, wahi aap ke WhatsApp status par lag jayegi.\n\nCaption chahiye to saath likh do: .vstatus mera caption');
    }
    try {
        let media = null;
        if (quoted && typeof quoted.download === 'function') {
            media = await quoted.download();
        } else {
            const { downloadMediaMessage } = require('@whiskeysockets/baileys');
            media = await downloadMediaMessage(mek, 'buffer', {}, { reuploadRequest: conn.updateMediaMessage, logger: console });
        }
        if (!media || !media.length) return ctx.reply('❌ Video/photo download nahi ho saki. Dobara try karo.');

        const caption = String(ctx.q || '').trim()
            || (vidMsg && vidMsg.caption) || (imgMsg && imgMsg.caption) || '';

        if (imgMsg && !vidMsg) {
            await conn.sendMessage('status@broadcast', { image: media, caption });
            return ctx.reply('✅ Photo status par lag gayi!');
        }

        const seconds = Number(vidMsg.seconds || 0);
        let buffer = media;
        if (seconds > MAX_SECONDS || buffer.length > TARGET_BYTES) {
            await ctx.reply('⏳ Video ' + (seconds > MAX_SECONDS ? '60 second se lambi hai, pehle 60 second ' : 'bari hai, ')
                + 'pixel wahi rakh kar status ke liye tayyar kar raha hoon…').catch(() => {});
            const fitted = await fitForStatus(buffer, seconds);
            if (fitted && fitted.length) buffer = fitted;
            else if (seconds > MAX_SECONDS) return ctx.reply('❌ Video tayyar nahi ho saki. Chhoti video try karo.');
        }

        await conn.sendMessage('status@broadcast', {
            video: buffer,
            mimetype: 'video/mp4',
            caption
        });
        conn.sendMessage(ctx.from, { react: { text: '✅', key: mek.key } }).catch(() => {});
        return ctx.reply('✅ Video status par lag gayi! Apna status check karo.');
    } catch (err) {
        console.error('[VSTATUS]', err && err.message);
        return ctx.reply('❌ Status nahi lag saka: ' + (err && err.message ? err.message : 'unknown error')
            + '\n💡 WhatsApp kabhi status post ko limit kar deta hai, thori der baad dobara try karo.');
    }
});

console.log('[VSTATUS] .vstatus command loaded (owner-only, reply video/photo -> own status)');
