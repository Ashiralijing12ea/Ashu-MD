// TikTok + Pinterest downloader — koi API key nahi chahiye
// 1) yt-dlp (lib/media-dl.js) se local download  2) Pinterest ke liye page ke og:video / og:image se
const axios = require('axios');
const { cmd } = require('../arslan');
const mediaDl = require('../lib/media-dl');

const UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36';

const pickUrl = (q, m) => {
    const raw = String(q || (m && m.quoted && (m.quoted.text || m.quoted.body)) || '');
    const hit = raw.match(/https?:\/\/[^\s]+/i);
    return hit ? hit[0].trim() : '';
};

const isTikTok = (u) => /^https?:\/\/([a-z0-9-]+\.)*(tiktok\.com|tiktokv\.com)\//i.test(u);
const isPinterest = (u) => /^https?:\/\/([a-z0-9-]+\.)*(pinterest\.[a-z.]+|pin\.it)\//i.test(u);

// ───────────────────────── TIKTOK ─────────────────────────
// v39: photo/slideshow post par yt-dlp fail hota tha (video hi nahi hoti).
// Pehle tikwm API: video ho to mp4, photo post ho to saari photos.
// tikwm fail ho to purana yt-dlp rasta.
async function tikwm(url) {
    const res = await axios.get('https://www.tikwm.com/api/', {
        params: { url, hd: 1 },
        headers: { 'User-Agent': UA },
        timeout: 30000, validateStatus: s => s >= 200 && s < 400
    });
    const data = res.data && res.data.data;
    if (!data || res.data.code !== 0) throw new Error('TIKWM_NO_DATA: ' + ((res.data && res.data.msg) || 'empty'));
    return data;
}
async function fetchBuffer(link, maxBytes) {
    const res = await axios.get(link, {
        responseType: 'arraybuffer', timeout: 60000, maxRedirects: 8,
        maxContentLength: maxBytes, maxBodyLength: maxBytes,
        headers: { 'User-Agent': UA, Referer: 'https://www.tiktok.com/' }
    });
    const buf = Buffer.from(res.data);
    if (buf.length < 5000) throw new Error('TOO_SMALL');
    return buf;
}
cmd({
    pattern: 'tiktok',
    alias: ['tt', 'tiktokdl', 'ttdl'],
    desc: 'Download TikTok video (no watermark when available)',
    category: 'download',
    use: '.tiktok <TikTok link>',
    react: '🎵',
    filename: __filename
}, async (conn, mek, m, { from, q, reply }) => {
    try {
        const url = pickUrl(q, m);
        if (!url || !isTikTok(url)) {
            return reply('*TIKTOK VIDEO DOWNLOAD KARNI HAI? 🎵*\n\nLink copy karo aur likho:\n*.tiktok <TikTok link>*\n\nYa kisi link wale message par reply karke *.tiktok* likho.');
        }
        await conn.sendMessage(from, { react: { text: '⏳', key: mek.key } }).catch(() => {});
        const caption = '*🎵 TIKTOK 🎵*\n*👑 BY :❯ ᯽𝐀𝐒𝐇𝐔-𝐌𝐃᯽ 👑*';
        let sent = false, stageErr = null;
        try {
            const data = await tikwm(url);
            const images = Array.isArray(data.images) ? data.images.filter(Boolean) : [];
            if (images.length && !Number(data.duration)) {
                // Photo/slideshow post — saari photos bhejo
                for (let i = 0; i < Math.min(images.length, 10); i++) {
                    const buf = await fetchBuffer(images[i], 20 * 1024 * 1024);
                    await conn.sendMessage(from, { image: buf, caption: i === 0 ? caption : undefined }, { quoted: mek });
                }
                sent = true;
            } else {
                const play = data.hdplay || data.play;
                if (!play) throw new Error('TIKWM_NO_PLAY');
                const buf = await fetchBuffer(play, 64 * 1024 * 1024);
                await conn.sendMessage(from, { video: buf, mimetype: 'video/mp4', caption }, { quoted: mek });
                sent = true;
            }
        } catch (e) {
            stageErr = e;
            console.warn('[TIKTOK] tikwm failed, trying yt-dlp:', e.message);
        }
        if (!sent) {
            const local = await mediaDl.downloadAnyVideo(url).catch(e => { e.message = 'yt-dlp: ' + e.message + ' | tikwm: ' + (stageErr && stageErr.message); throw e; });
            await conn.sendMessage(from, { video: local.buffer, mimetype: 'video/mp4', caption }, { quoted: mek });
        }
        await conn.sendMessage(from, { react: { text: '✅', key: mek.key } }).catch(() => {});
    } catch (e) {
        console.warn('[TIKTOK]', e.message, e.details || '');
        const tooBig = /TOO_BIG|max-filesize|maxContentLength/i.test(String(e.message) + JSON.stringify(e.details || ''));
        await reply(tooBig
            ? '❌ Video bohat bari hai, WhatsApp par nahi bheji ja sakti.'
            : '❌ TikTok download nahi ho saka. Link public hona chahiye.\n💡 Wajah: ' + String(e.message || 'unknown').slice(0, 160));
    }
});

// ───────────────────────── PINTEREST ─────────────────────────
function metaContent(html, prop) {
    const re1 = new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*content=["']([^"']+)["']`, 'i');
    const re2 = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["']${prop}["']`, 'i');
    const hit = html.match(re1) || html.match(re2);
    return hit ? hit[1].replace(/&amp;/g, '&') : '';
}

async function pinterestPage(url) {
    const res = await axios.get(url, {
        headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' },
        maxRedirects: 8, timeout: 20000, responseType: 'text',
        validateStatus: s => s >= 200 && s < 400
    });
    const html = String(res.data || '');
    const video = metaContent(html, 'og:video') || metaContent(html, 'og:video:url') || metaContent(html, 'twitter:player:stream');
    let image = metaContent(html, 'og:image') || metaContent(html, 'twitter:image');
    if (image) image = image.replace(/\/(?:\d+x\d*|\d+x)\//, '/originals/');
    const title = metaContent(html, 'og:title');
    return { video, image, title };
}

cmd({
    pattern: 'pinterest',
    alias: ['pin', 'pindl', 'pinterestdl'],
    desc: 'Download Pinterest video or image from a pin link',
    category: 'download',
    use: '.pinterest <Pinterest link>',
    react: '📌',
    filename: __filename
}, async (conn, mek, m, { from, q, reply }) => {
    try {
        const url = pickUrl(q, m);
        if (!url || !isPinterest(url)) {
            return reply('*PINTEREST VIDEO / PHOTO DOWNLOAD KARNI HAI? 📌*\n\nPin ka link copy karo aur likho:\n*.pinterest <Pinterest link>*\n\nYa kisi link wale message par reply karke *.pinterest* likho.');
        }
        await conn.sendMessage(from, { react: { text: '⏳', key: mek.key } }).catch(() => {});

        // 1) video pin -> yt-dlp
        try {
            const local = await mediaDl.downloadAnyVideo(url);
            await conn.sendMessage(from, {
                video: local.buffer,
                mimetype: 'video/mp4',
                caption: '*📌 PINTEREST VIDEO 📌*\n*👑 BY :❯ ᯽𝐀𝐒𝐇𝐔-𝐌𝐃᯽ 👑*'
            }, { quoted: mek });
            return await conn.sendMessage(from, { react: { text: '✅', key: mek.key } }).catch(() => {});
        } catch (e) {
            console.warn('[PINTEREST] yt-dlp failed, trying page meta:', e.message);
        }

        // 2) page ke og:video / og:image se (image pins bhi yahin se)
        const page = await pinterestPage(url);
        const caption = `*📌 PINTEREST ${page.video && /\.mp4/i.test(page.video) ? 'VIDEO' : 'PHOTO'} 📌*${page.title ? `\n*${page.title}*` : ''}\n*👑 BY :❯ ᯽𝐀𝐒𝐇𝐔-𝐌𝐃᯽ 👑*`;
        if (page.video && /\.mp4/i.test(page.video)) {
            await conn.sendMessage(from, { video: { url: page.video }, mimetype: 'video/mp4', caption }, { quoted: mek });
        } else if (page.image) {
            await conn.sendMessage(from, { image: { url: page.image }, caption }, { quoted: mek });
        } else {
            return reply('❌ Is pin se video ya photo nahi mili. Link sahi aur public hona chahiye.');
        }
        await conn.sendMessage(from, { react: { text: '✅', key: mek.key } }).catch(() => {});
    } catch (e) {
        console.warn('[PINTEREST]', e.message);
        await reply('❌ Pinterest se download nahi ho saka. Link check karo aur dobara try karo.');
    }
});
