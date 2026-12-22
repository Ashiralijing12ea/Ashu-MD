// plugins/zz-audios-sticker.js — .audios (video par reply) -> video sticker
// User: ".audio s likhen aur video ko reply karen aur video sticker ban jay"
// Aliases: .audios .audio .audiosticker .vsticker
// Note: .audio pehle se .play (gana) ka alias tha — is liye ye file zz- se
// shuru hoti hai (song.js ke baad load) aur .audio par agar video reply na
// ho to purana gana wala kaam hi hota hai, kuch tootta nahi.
// WhatsApp ka NATIVE sound sticker: ek hi sticker, speaker icon ke saath,
// tap karne par video ki awaaz bajti hai. Baileys 7.3 sendMessage({sticker,
// sound}) ko audioStickerMessage mein wrap karta hai (animated webp + ogg opus
// alag alag upload). Native send fail ho to purana sticker+voice fallback.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { downloadContentFromMessage } = require('@whiskeysockets/baileys');
const { cmd, findCommand } = require('../arslan');

const ffmpegBin = () => { try { return require('@ffmpeg-installer/ffmpeg').path || 'ffmpeg'; } catch (_) { return 'ffmpeg'; } };
function run(args, timeout = 120000) {
    return new Promise((resolve, reject) => {
        const p = spawn(ffmpegBin(), ['-y', '-hide_banner', '-loglevel', 'error', ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
        let err = '';
        const t = setTimeout(() => { try { p.kill('SIGKILL'); } catch (_) {} reject(new Error('Sticker banne mein bohat der lagi (timeout)')); }, timeout);
        p.stderr.on('data', d => { err += d; if (err.length > 6000) err = err.slice(-3000); });
        p.on('error', e => { clearTimeout(t); reject(e); });
        p.on('close', c => { clearTimeout(t); c === 0 ? resolve() : reject(new Error(err.trim().split('\n').pop() || 'ffmpeg error')); });
    });
}

function unwrap(msg) {
    let inner = msg;
    for (let i = 0; i < 4 && inner; i++) {
        const nx = (inner.viewOnceMessageV2 || inner.viewOnceMessage || inner.viewOnceMessageV2Extension || inner.ephemeralMessage || inner.documentWithCaptionMessage || {}).message;
        if (!nx) break; inner = nx;
    }
    return inner;
}
// Quoted (reply) ya caption wali video -> { node, kind } warna null. Download nahi karta.
function findVideo(m, mek) {
    for (const src of [m && m.quoted && m.quoted.message, mek && mek.message]) {
        const inner = unwrap(src);
        if (!inner) continue;
        if (inner.videoMessage) return { node: inner.videoMessage, kind: 'video' };
        const doc = inner.documentMessage;
        if (doc && /^video\//i.test(doc.mimetype || '')) return { node: doc, kind: 'document' };
    }
    return null;
}

const MAX_BYTES = 60 * 1024 * 1024;
const STICKER_MAX = 500 * 1024; // WhatsApp animated sticker limit ke andar
// Pehle achi quality, size zyada ho to halki quality/fps/duration dobara try
const ATTEMPTS = [
    { t: 8, fps: 15, q: 55 },
    { t: 8, fps: 12, q: 42 },
    { t: 6, fps: 10, q: 35 },
    { t: 4, fps: 10, q: 28 }
];

async function videoToSticker(input, dir) {
    let best = null;
    for (let i = 0; i < ATTEMPTS.length; i++) {
        const a = ATTEMPTS[i];
        const out = path.join(dir, `out${i}.webp`);
        await run(['-i', input, '-t', String(a.t), '-an',
            // Sound sticker poora 512x512 bhara hona chahiye — cover/crop, khali kinare nahi
            '-vf', `fps=${a.fps},scale=512:512:force_original_aspect_ratio=increase,crop=512:512,format=rgba`,
            '-loop', '0', '-c:v', 'libwebp', '-quality', String(a.q), '-compression_level', '6', out]);
        const buf = fs.readFileSync(out);
        if (!best || buf.length < best.buf.length) best = { buf, seconds: a.t };
        if (buf.length <= STICKER_MAX) return { buf, seconds: a.t };
    }
    return best; // sab se chhota wala; phir bhi bara ho to WhatsApp mana kar sakta hai
}

// Video ki awaaz (sticker jitni hi, pehle seconds) -> opus voice note buffer.
// Video mein audio track na ho to null (sticker phir bhi jayega).
async function extractAudio(input, dir, seconds) {
    const out = path.join(dir, 'sound.ogg');
    try {
        await run(['-i', input, '-t', String(seconds), '-vn', '-map', '0:a:0',
            '-c:a', 'libopus', '-b:a', '64k', '-ar', '48000', '-ac', '1', out], 60000);
    } catch (_) { return null; }
    try {
        const buf = fs.readFileSync(out);
        return buf.length > 1024 ? buf : null;
    } catch (_) { return null; }
}

cmd({
    pattern: 'audios',
    alias: ['audio', 'audiosticker', 'vsticker'],
    desc: 'Video ko reply karke awaaz wala (sound) sticker banao',
    category: 'photoedit',
    react: '🧩',
    use: '.audios (video par reply)',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const video = findVideo(m, mek);
    if (!video) {
        // .audio bina video reply ke = purana gana search (kuch nahi tootta)
        if (ctx.command === 'audio') {
            const song = findCommand('song');
            if (song && typeof song.function === 'function') return song.function(conn, mek, m, ctx);
        }
        return ctx.reply('🧩 Kisi *video* par reply karke `.audios` likho, awaaz wala sticker ban jayega — sticker par tap karne se video ki awaaz bajegi.\n\nMisal: video ko reply karo → `.audios`');
    }
    const dir = path.join(os.tmpdir(), 'ashu-audios-' + crypto.randomBytes(5).toString('hex'));
    fs.mkdirSync(dir, { recursive: true });
    try {
        conn.sendMessage(ctx.from, { react: { text: '⏳', key: mek.key } }).catch(() => {});
        const stream = await downloadContentFromMessage(video.node, video.kind);
        const chunks = []; let total = 0;
        for await (const c of stream) { total += c.length; if (total > MAX_BYTES) throw new Error('Video bohat bari hai (60MB se kam bhejo)'); chunks.push(c); }
        const input = path.join(dir, 'in.mp4');
        fs.writeFileSync(input, Buffer.concat(chunks));
        const { buf: sticker, seconds } = await videoToSticker(input, dir);
        const sound = await extractAudio(input, dir, seconds);
        if (sound) {
            // NATIVE sound sticker: ek hi message, speaker icon, tap = awaaz.
            // Baileys {sticker, sound} ko audioStickerMessage bana deta hai.
            try {
                await conn.sendMessage(ctx.from, { sticker, sound, isAnimated: true }, { quoted: mek });
            } catch (e) {
                // Native fail (purana client/channel waghera) — purana tareeqa:
                // sticker + awaaz voice note mein, taake kuch na rukay.
                console.error('[AUDIOS-NATIVE-FALLBACK]', e.message);
                await conn.sendMessage(ctx.from, { sticker, isAnimated: true }, { quoted: mek });
                await conn.sendMessage(ctx.from, { audio: sound, mimetype: 'audio/ogg; codecs=opus', ptt: true }, { quoted: mek })
                    .catch(e2 => console.error('[AUDIOS-SOUND-SEND]', e2.message));
            }
        } else {
            await conn.sendMessage(ctx.from, { sticker, isAnimated: true }, { quoted: mek });
            ctx.reply('🔇 Is video mein awaaz nahi thi, is liye sirf sticker bheja hai.').catch(() => {});
        }
        conn.sendMessage(ctx.from, { react: { text: '✅', key: mek.key } }).catch(() => {});
    } catch (e) {
        console.error('[AUDIOS-STICKER]', e.message);
        conn.sendMessage(ctx.from, { react: { text: '❌', key: mek.key } }).catch(() => {});
        ctx.reply('❌ Video sticker nahi ban saka: ' + e.message);
    } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {} }
});
