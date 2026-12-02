// ᯽𝐀𝐒𝐇𝐔-𝐌𝐃᯽ — YouTube drama search and download
// .drama <name> — search + seedha download aur send (reply ki zaroorat nahi)
const { cmd } = require('../arslan');
const yts = require('yt-search');
const config = require('../config');
const mediaDl = require('../lib/media-dl');

const axios = require('axios');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

function toVideo(id, title, seconds, views, channel) {
    seconds = Number(seconds) || 0;
    const mm = Math.floor(seconds / 60), ss = String(seconds % 60).padStart(2, '0');
    return {
        videoId: id, title: title || 'Drama', seconds,
        timestamp: seconds >= 3600 ? `${Math.floor(seconds / 3600)}:${String(mm % 60).padStart(2, '0')}:${ss}` : `${mm}:${ss}`,
        views: Number(views) || 0, author: { name: channel || 'Unknown' },
        url: `https://www.youtube.com/watch?v=${id}`, thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`
    };
}
const clockToSec = t => String(t || '').split(':').reduce((a, b) => a * 60 + (Number(b) || 0), 0);

// Backup 1: YouTube search page seedha scrape (ytInitialData)
async function searchYoutubeHtml(q) {
    const r = await axios.get('https://www.youtube.com/results', {
        params: { search_query: q, hl: 'en' }, timeout: 20000, responseType: 'text',
        headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9', Cookie: 'CONSENT=YES+1; SOCS=CAI' }
    });
    const m = String(r.data).match(/var ytInitialData\s*=\s*(\{.+?\});<\/script>/s);
    if (!m) throw new Error('ytInitialData not found');
    const data = JSON.parse(m[1]);
    const out = [];
    (function walk(o) {
        if (!o || typeof o !== 'object') return;
        if (o.videoRenderer && o.videoRenderer.videoId) {
            const v = o.videoRenderer;
            const views = Number(String((v.viewCountText && v.viewCountText.simpleText) || '').replace(/[^\d]/g, '')) || 0;
            out.push(toVideo(v.videoId, v.title && v.title.runs && v.title.runs[0] && v.title.runs[0].text,
                clockToSec(v.lengthText && v.lengthText.simpleText), views,
                v.ownerText && v.ownerText.runs && v.ownerText.runs[0] && v.ownerText.runs[0].text));
            return;
        }
        for (const k of Object.keys(o)) walk(o[k]);
    })(data);
    return out;
}

// Backup 2: Piped / Invidious public APIs (YouTube server IP block kare to)
const PIPED = ['https://pipedapi.kavin.rocks', 'https://pipedapi.adminforge.de', 'https://api.piped.private.coffee'];
const INVIDIOUS = ['https://inv.nadeko.net', 'https://yewtu.be', 'https://invidious.nerdvpn.de'];
async function searchPipedInvidious(q) {
    for (const base of PIPED) {
        try {
            const r = await axios.get(base + '/search', { params: { q, filter: 'videos' }, timeout: 12000, headers: { 'User-Agent': UA } });
            const items = ((r.data && r.data.items) || []).filter(i => i.url && i.url.includes('v='));
            if (items.length) return items.map(i => toVideo(i.url.split('v=')[1].split('&')[0], i.title, i.duration, i.views, i.uploaderName));
        } catch (_) {}
    }
    for (const base of INVIDIOUS) {
        try {
            const r = await axios.get(base + '/api/v1/search', { params: { q, type: 'video' }, timeout: 12000, headers: { 'User-Agent': UA } });
            const items = (Array.isArray(r.data) ? r.data : []).filter(i => i.videoId);
            if (items.length) return items.map(i => toVideo(i.videoId, i.title, i.lengthSeconds, i.viewCount, i.author));
        } catch (_) {}
    }
    return [];
}

function cleanFileName(value) {
    return String(value || 'drama')
        .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 100) || 'drama';
}

cmd({
    pattern: 'drama',
    alias: ['darama', 'dramadl'],
    desc: 'YouTube par 15+ minute drama search aur download',
    category: 'download',
    react: '🎬',
    use: '.drama <drama name>',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const reply = ctx.reply || (text => conn.sendMessage(ctx.from || mek.key.remoteJid, { text }, { quoted: mek }));
    const chat = ctx.from || mek.key?.remoteJid;
    const query = String(ctx.q || '').trim();

    try {
        if (!query) return reply('⚠️ Drama ka naam likho.\nExample: *.drama Ertugrul episode*');
        if (/youtube\.com\/|youtu\.be\//i.test(query)) {
            return reply('❌ Link nahi, sirf drama ka naam likho.');
        }

        await reply('🔎 Drama search ho raha hai, please wait…');
        let video = null;
        // Lambi video pehle, phir chhoti; kuch na mile to pehli koi bhi 60s+ video
        const pick = vids => (vids || []).find(i => Number(i.seconds) >= 900) || (vids || []).find(i => Number(i.seconds) >= 420) ||
            (vids || []).find(i => Number(i.seconds) >= 180) || (vids || []).find(i => Number(i.seconds) >= 60);
        const queries = [`${query} full episode`, query, `${query} drama`, `${query} urdu drama`];
        const steps = [
            ['yt-search', async q => (await yts(q)).videos],
            ['youtube-html', q => searchYoutubeHtml(q)],
            ['yt-dlp', q => mediaDl.searchYoutube(q, 10)],
            ['piped/invidious', q => searchPipedInvidious(q)]
        ];
        for (const [name, fn] of steps) {
            for (const q of queries) {
                try { video = pick(await fn(q)); }
                catch (e) { console.warn(`[ASHU MD DRAMA] ${name} failed:`, e.message); break; }
                if (video) break;
            }
            if (video) { console.log(`[ASHU MD DRAMA] found via ${name}: ${video.title}`); break; }
        }
        if (!video) return reply('❌ Is naam ka suitable drama nahi mila. Naam thoda badal kar likho (jaise: Ertugrul episode 1).');

        const caption = [
            '╭━━━〔 🎬 𝐃𝐑𝐀𝐌𝐀 𝐃𝐎𝐖𝐍𝐋𝐎𝐀𝐃𝐄𝐑 〕━━━╮',
            `┃ 🎞️ Title: ${video.title}`,
            `┃ ⏱️ Duration: ${video.timestamp}`,
            `┃ 👁️ Views: ${Number(video.views || 0).toLocaleString()}`,
            `┃ 📺 Channel: ${video.author?.name || 'Unknown'}`,
            '┃',
            '┃ ⏳ Download shuru hai... (3-10 min lag sakte hain)',
            '╰━━━━━━━━━━━━━━━━━━━━╯',
            `\n${config.BOT_FOOTER || '© ᯽𝐀𝐒𝐇𝐔-𝐌𝐃᯽'}`
        ].join('\n');

        await conn.sendMessage(chat, {
            image: { url: video.thumbnail },
            caption
        }, { quoted: mek }).catch(() => reply(caption));

        // Seedha download aur send — koi reply ki zaroorat nahi
        let dl = null;
        try {
            await conn.sendMessage(chat, { react: { text: '⏳', key: mek.key } }).catch(() => {});

            // Apne server par yt-dlp se download (koi third-party API nahi)
            dl = await mediaDl.downloadFullVideoFile(video.url, { maxBytes: 400 * 1024 * 1024 });

            const title = cleanFileName(video.title);
            const mb = (dl.size / 1048576).toFixed(0);
            const cap = `╭━━━〔 🎬 𝐃𝐑𝐀𝐌𝐀 〕━━━╮\n┃ ${video.title}\n┃ 📦 ${mb} MB · ${dl.height}p\n╰━━━━━━━━━━━━━━━━━━━━╯`;
            try {
                await conn.sendMessage(chat, { video: { url: dl.path }, mimetype: 'video/mp4', caption: cap }, { quoted: mek });
            } catch (e) {
                // video send fail ho to document ke tor par bhej do
                console.warn('[ASHU MD DRAMA] video send failed, trying document:', e.message);
                await conn.sendMessage(chat, { document: { url: dl.path }, mimetype: 'video/mp4', fileName: `${title}.mp4`, caption: cap }, { quoted: mek });
            }
            await conn.sendMessage(chat, { react: { text: '✅', key: mek.key } }).catch(() => {});
        } catch (error) {
            console.error('[ASHU MD DRAMA] Failed:', (error.details && error.details.join(' | ')) || error.message);
            await conn.sendMessage(chat, { react: { text: '❌', key: mek.key } }).catch(() => {});
            const why = mediaDl.explainError(error);
            await reply('❌ Drama download/send nahi ho saki.' + (why ? '\n\n💡 ' + why : '\nThori der baad dobara try karo.'));
        } finally {
            if (dl && dl.cleanup) dl.cleanup();
        }
    } catch (error) {
        console.error('[ASHU MD DRAMA] Command failed:', error.message);
        return reply('❌ Drama search mein error aaya. Thori dair baad dobara try karo.');
    }
});
