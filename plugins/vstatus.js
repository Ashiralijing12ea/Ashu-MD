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

// lib/msg.js mein m.quoted = { message: quotedMessage, mtype, msg, download }
// hota hai — quoted.videoMessage NAHI hota (v44 ki ghalti yahi thi, is liye
// reply wali video milti hi nahi thi aur help text aa jata tha).
// .audios wala proven tareeqa: m.quoted.message ko unwrap karke node nikalo.
function unwrap(msg) {
    let inner = msg;
    for (let i = 0; i < 5 && inner; i++) {
        const nx = (inner.viewOnceMessageV2 || inner.viewOnceMessage || inner.viewOnceMessageV2Extension
            || inner.ephemeralMessage || inner.documentWithCaptionMessage || {}).message;
        if (!nx) break; inner = nx;
    }
    return inner;
}
function findMedia(m, mek) {
    const rawQuoted = mek && mek.message && mek.message.extendedTextMessage
        && mek.message.extendedTextMessage.contextInfo
        && mek.message.extendedTextMessage.contextInfo.quotedMessage;
    const sources = [
        { src: m && m.quoted && m.quoted.message, quoted: true },
        { src: rawQuoted, quoted: true },
        { src: mek && mek.message, quoted: false }
    ];
    for (const { src, quoted } of sources) {
        const inner = unwrap(src);
        if (!inner) continue;
        if (inner.videoMessage) return { node: inner.videoMessage, kind: 'video', quoted };
        if (inner.imageMessage) return { node: inner.imageMessage, kind: 'image', quoted };
        const doc = inner.documentMessage;
        if (doc && /^video\//i.test(doc.mimetype || '')) return { node: doc, kind: 'document', quoted, asVideo: true };
        if (doc && /^image\//i.test(doc.mimetype || '')) return { node: doc, kind: 'document', quoted, asImage: true };
    }
    // Aakhri sahara: m.quoted.mtype/msg (lib/msg.js hamesha ye bharta hai)
    const q = m && m.quoted;
    if (q && q.msg && (q.mtype === 'videoMessage' || q.mtype === 'imageMessage')) {
        return { node: q.msg, kind: q.mtype === 'videoMessage' ? 'video' : 'image', quoted: true };
    }
    return null;
}
async function downloadNode(m, found) {
    // Reply wali media: lib/msg.js ka quoted.download() (proven), fail ho to node se seedha.
    if (found.quoted && m && m.quoted && typeof m.quoted.download === 'function') {
        try { const b = await m.quoted.download(); if (b && b.length) return b; } catch (_) {}
    }
    const { downloadContentFromMessage } = require('@whiskeysockets/baileys');
    const stream = await downloadContentFromMessage(found.node, found.kind);
    const chunks = [];
    for await (const c of stream) chunks.push(c);
    return Buffer.concat(chunks);
}

// Status ke liye statusJidList LAZMI hai: Baileys sirf list walon ko hi
// status encrypt karke bhejta hai. List na ho to send "kamyaab" ho jata hai
// lekin status kisi ko — khud ko bhi — nazar nahi aata (v45 ki ghalti).
// Bot ke paas contacts store nahi, is liye list = apna number + saare
// groups ke members (gcstatus wala proven tareeqa, bas saare groups).
function normJid(j) {
    const s = String(j || '');
    if (!s.endsWith('@s.whatsapp.net')) return null;
    const num = s.split('@')[0].split(':')[0].replace(/[^0-9]/g, '');
    return num ? num + '@s.whatsapp.net' : null;
}
async function buildStatusJidList(conn) {
    const set = new Set();
    const own = normJid(conn && conn.user && conn.user.id);
    if (own) set.add(own);
    try {
        const groups = await conn.groupFetchAllParticipating();
        for (const g of Object.values(groups || {})) {
            for (const p of (g && g.participants) || []) {
                const j = normJid(p.phoneNumber || p.id);
                if (j) set.add(j);
                if (set.size >= 1000) break;
            }
            if (set.size >= 1000) break;
        }
    } catch (e) {
        console.error('[VSTATUS] group list nahi mili:', e && e.message);
    }
    return [...set];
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
    const found = findMedia(m, mek);
    if (!found) {
        return ctx.reply('📸 *VSTATUS*\n\nVideo ya photo ko reply karke *.vstatus* likho, wahi aap ke WhatsApp status par lag jayegi.\n\nCaption chahiye to saath likh do: .vstatus mera caption');
    }
    const isVideo = found.kind === 'video' || found.asVideo;
    try {
        const media = await downloadNode(m, found);
        if (!media || !media.length) return ctx.reply('❌ Video/photo download nahi ho saki. Dobara try karo.');

        const caption = String(ctx.q || '').trim() || found.node.caption || '';

        const statusJidList = await buildStatusJidList(conn);
        if (!statusJidList.length) return ctx.reply('❌ Status ki list nahi ban saki. Dobara try karo.');
        const opts = { statusJidList };

        if (!isVideo) {
            await conn.sendMessage('status@broadcast', { image: media, caption }, opts);
            return ctx.reply('✅ Photo status par lag gayi! (' + statusJidList.length + ' logon ko dikhegi)');
        }

        const seconds = Number(found.node.seconds || 0);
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
        }, opts);
        conn.sendMessage(ctx.from, { react: { text: '✅', key: mek.key } }).catch(() => {});
        return ctx.reply('✅ Video status par lag gayi! (' + statusJidList.length + ' logon ko dikhegi) Apna status check karo.');
    } catch (err) {
        console.error('[VSTATUS]', err && err.message);
        return ctx.reply('❌ Status nahi lag saka: ' + (err && err.message ? err.message : 'unknown error')
            + '\n💡 WhatsApp kabhi status post ko limit kar deta hai, thori der baad dobara try karo.');
    }
});

console.log('[VSTATUS] .vstatus command loaded (owner-only, reply video/photo -> own status)');
