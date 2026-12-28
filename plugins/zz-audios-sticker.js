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

// Sticker pack metadata (EXIF): sticker tap / add-to-favorites par
// pack name "POWERED BY ASHU MD" nazar aata hai. WhatsApp animated webp ke
// EXIF chunk mein TIFF tag 0x5741 ke andar JSON parhta hai.
const STICKER_PACK_NAME = 'POWERED BY ASHU MD';
const STICKER_PACK_AUTHOR = 'ASHU-MD';
function addStickerExif(webp) {
    try {
        if (!Buffer.isBuffer(webp) || webp.length < 21) return webp;
        if (webp.toString('ascii', 0, 4) !== 'RIFF' || webp.toString('ascii', 8, 12) !== 'WEBP') return webp;
        // Pehle se EXIF ho to dobara nahi lagana
        if (webp.includes(Buffer.from('EXIF'))) return webp;
        const json = Buffer.from(JSON.stringify({
            'sticker-pack-id': 'ashu-md-audios',
            'sticker-pack-name': STICKER_PACK_NAME,
            'sticker-pack-publisher': STICKER_PACK_AUTHOR,
            emojis: ['🧩']
        }), 'utf8');
        // TIFF header + ek IFD entry (tag 0x5741, type undefined, JSON bytes)
        const exif = Buffer.alloc(26 + json.length);
        exif.write('II', 0, 'ascii');
        exif.writeUInt16LE(42, 2);
        exif.writeUInt32LE(8, 4);          // pehla IFD offset
        exif.writeUInt16LE(1, 8);          // entries ki tadaad
        exif.writeUInt16LE(0x5741, 10);    // WhatsApp sticker tag
        exif.writeUInt16LE(7, 12);         // type: undefined
        exif.writeUInt32LE(json.length, 14);
        exif.writeUInt32LE(26, 18);        // JSON ka offset
        exif.writeUInt32LE(0, 22);         // agla IFD: koi nahi
        json.copy(exif, 26);
        // RIFF chunk: 'EXIF' + size + payload (+ odd size par pad byte)
        const chunk = Buffer.alloc(8 + exif.length + (exif.length % 2));
        chunk.write('EXIF', 0, 'ascii');
        chunk.writeUInt32LE(exif.length, 4);
        exif.copy(chunk, 8);
        const out = Buffer.concat([webp, chunk]);
        out.writeUInt32LE(out.length - 8, 4); // RIFF size update
        // VP8X flags mein EXIF bit (0x08) set karo, warna client EXIF ignore karta hai
        if (out.toString('ascii', 12, 16) === 'VP8X') out[20] |= 0x08;
        return out;
    } catch (_) { return webp; } // metadata fail ho to sticker phir bhi jayega
}

const MAX_BYTES = 60 * 1024 * 1024;
const STICKER_MAX = 500 * 1024; // WhatsApp animated sticker limit ke andar
const SOUND_MAX_SECONDS = 60; // sticker + awaaz 60 second tak, ek hi sound sticker mein
// Poori video ka sticker: lambai utni hi, lekin size limit ke andar rakhne
// ke liye lambi video par fps/quality khud kam ho jaati hai.
function attemptsFor(seconds) {
    const t = Math.max(1, Math.min(seconds || SOUND_MAX_SECONDS, SOUND_MAX_SECONDS));
    if (t <= 12) return [
        { t, fps: 10, q: 42 }, { t, fps: 8, q: 30 },
        { t, fps: 6, q: 20 }, { t, fps: 5, q: 12 }
    ];
    if (t <= 30) return [
        { t, fps: 6, q: 32 }, { t, fps: 5, q: 22 },
        { t, fps: 4, q: 15 }, { t, fps: 3, q: 10 }
    ];
    return [
        { t, fps: 4, q: 24 }, { t, fps: 3, q: 16 },
        { t, fps: 3, q: 10 }, { t, fps: 2, q: 7 }
    ];
}

async function videoToSticker(input, dir, seconds) {
    let best = null;
    const attempts = attemptsFor(seconds);
    for (let i = 0; i < attempts.length; i++) {
        const a = attempts[i];
        const out = path.join(dir, `out${i}.webp`);
        await run(['-i', input, '-t', String(a.t), '-an',
            '-vf', `fps=${a.fps},scale=512:512:force_original_aspect_ratio=increase,crop=512:512,format=rgba`,
            '-loop', '0', '-c:v', 'libwebp', '-quality', String(a.q), '-compression_level', '4', out], 240000);
        const buf = fs.readFileSync(out);
        if (!best || buf.length < best.buf.length) best = { buf, seconds: a.t };
        if (buf.length <= STICKER_MAX) return { buf: addStickerExif(buf), seconds: a.t };
    }
    return { buf: addStickerExif(best.buf), seconds: best.seconds };
}

// Video ki awaaz (sticker jitni hi, pehle seconds) -> opus voice note buffer.
// Video mein audio track na ho to null (sticker phir bhi jayega).
async function extractAudio(input, dir, seconds) {
    const out = path.join(dir, 'sound.ogg');
    try {
        await run(['-i', input, '-t', String(seconds), '-vn', '-map', '0:a:0',
            '-c:a', 'libopus', '-b:a', '32k', '-ar', '48000', '-ac', '1', out], 120000);
    } catch (_) { return null; }
    try {
        const buf = fs.readFileSync(out);
        return buf.length > 1024 ? buf : null;
    } catch (_) { return null; }
}

// Sound sticker seedha bhejo: Baileys ka {sticker, sound} rasta 30 second se
// lambi awaaz rok deta hai, is liye stickerMessage ke andar audioMessage khud
// laga kar audioStickerMessage mein wrap karte hain (speaker icon wala sticker).
async function sendSoundSticker(conn, jid, sticker, sound, seconds, quoted) {
    const { prepareWAMessageMedia, generateWAMessageFromContent } = require('@whiskeysockets/baileys');
    const opts = { upload: conn.waUploadToServer };
    const [prepared, audioPrepared] = await Promise.all([
        prepareWAMessageMedia({ sticker, isAnimated: true }, opts),
        prepareWAMessageMedia({ audio: sound, mimetype: 'audio/ogg; codecs=opus', seconds: Math.ceil(seconds) }, opts)
    ]);
    prepared.stickerMessage.audioMessage = audioPrepared.audioMessage;
    const content = { audioStickerMessage: { message: prepared } };
    const msg = generateWAMessageFromContent(jid, content, { userJid: conn.user && conn.user.id, quoted });
    await conn.relayMessage(jid, msg.message, { messageId: msg.key.id });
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
        const videoSeconds = Number(video.node && video.node.seconds) || SOUND_MAX_SECONDS;
        const { buf: sticker } = await videoToSticker(input, dir, videoSeconds);
        const sound = await extractAudio(input, dir, Math.min(videoSeconds, SOUND_MAX_SECONDS));
        if (sound) {
            // NATIVE sound sticker: ek hi message, speaker icon, tap = awaaz.
            // Baileys {sticker, sound} ko audioStickerMessage bana deta hai.
            try {
                await sendSoundSticker(conn, ctx.from, sticker, sound, Math.min(videoSeconds, SOUND_MAX_SECONDS), mek);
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

module.exports = { addStickerExif, STICKER_PACK_NAME };
