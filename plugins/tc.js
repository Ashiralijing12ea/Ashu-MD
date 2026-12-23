// plugins/tc.js — .tc video <country name ya naam>
// XNXX (18+) public search, dost ke bot wali .tc style mein.
// OWNER-ONLY aur sirf private chat mein — group/channel mein kabhi nahi.
// Leak / hidden cam / non-consensual aur underage search band hai.
const { cmd } = require('../arslan');
const config = require('../config');
const mediaDl = require('../lib/media-dl');

const BOT = () => config.BOT_NAME || '᯽𝐀𝐒𝐇𝐔-𝐌𝐃᯽';
const SEARCH_TIMEOUT_MS = 20000;
const DOWNLOAD_BUDGET_MS = 150000;
const running = new Set();
const BLOCKED = /\b(underage|under\s*age|minor|child|children|kid|kids|teen|teens|schoolgirl|schoolboy|loli|shota|preteen|young\s*teen|leak|leaked|leaks|hidden\s*cam|spy\s*cam|spycam|revenge|non[-\s]?consensual|without\s*consent|blackmail|\d{1,2}\s*(yo|y\.?o\.?|years?\s*old))\b/i;

function withTimeout(promise, ms, label) {
    let timer;
    const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(label || 'TIMEOUT')), ms); });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function decodeEntities(s) {
    return String(s || '')
        .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
        .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
}

// .tc video <query> ya .tc <query> — "video" lafz query se hata do.
function parseQuery(raw) {
    return String(raw || '').trim().replace(/^video\b\s*/i, '').trim();
}

function parseResults(html) {
    const out = [];
    const seen = new Set();
    const blocks = String(html || '').split('thumb-block').slice(1);
    for (const b of blocks) {
        const href = (b.match(/href="((?:https?:\/\/www\.xnxx\.com)?\/video-[^"]+)"/) || [])[1];
        if (!href) continue;
        const url = href.startsWith('http') ? href : 'https://www.xnxx.com' + href;
        if (seen.has(url)) continue;
        const title = decodeEntities((b.match(/<img[^>]+alt="([^"]*)"/) || [])[1] ||
            (b.match(/title="([^"]*)"/) || [])[1] || 'Video');
        const thumb = (b.match(/<img[^>]+(?:data-src|src)="(https?:\/\/[^"]+)"/) || [])[1] || null;
        const dur = (b.match(/metadata[\s\S]{0,300}?(\d{1,2}:\d{2}(?::\d{2})?|\d+\s*min)/i) || [])[1] || '';
        seen.add(url);
        out.push({ title, url, thumb, duration: dur });
        if (out.length >= 10) break;
    }
    return out;
}

async function searchXnxx(query) {
    const url = 'https://www.xnxx.com/search/' + encodeURIComponent(query);
    const res = await withTimeout(fetch(url, {
        headers: {
            'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
            'accept-language': 'en-US,en;q=0.9'
        },
        redirect: 'follow'
    }), SEARCH_TIMEOUT_MS, 'SEARCH_TIMEOUT');
    if (!res.ok) throw new Error('XN_HTTP_' + res.status);
    return parseResults(await res.text());
}

cmd({
    pattern: 'tc',
    alias: ['tcvideo'],
    desc: 'TC video search (18+, owner only, private chat)',
    category: 'download',
    ownerOnly: true,
    react: '🔞',
    use: '.tc video <country name ya naam>',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const from = String(ctx.from || '');
    if (ctx.isGroup || from.endsWith('@g.us') || from.endsWith('@newsletter')) {
        return ctx.reply('🔞 Ye command sirf private chat mein chalti hai. Apne number par khud ko message karke wahan use karo.');
    }
    const query = parseQuery(ctx.q || ctx.text || '');
    if (!query) {
        return ctx.reply(
            `🔞 *${BOT()} TC VIDEO (18+)*\n\n` +
            'Use: .tc video <country name ya naam>\n' +
            'Example: .tc video pakistan\n\n' +
            'Search karke video yahin private chat mein bhej dunga.'
        );
    }
    if (BLOCKED.test(query)) return ctx.reply('❌ Is search ki ijazat nahi hai. Leak wali video nahi milegi.');
    const guardKey = String(ctx.senderNumber || ctx.sender || from);
    if (running.has(guardKey)) return ctx.reply('⏳ Pehli .tc abhi chal rahi hai, intezaar karo.');
    running.add(guardKey);
    try {
        await ctx.reply(`🔞 *${query}* search kar raha hoon…`);
        const results = await searchXnxx(query);
        // Title mein blocked lafz ho to woh result bhi chhor do.
        const item = results.find(r => !BLOCKED.test(r.title));
        if (!item) return ctx.reply('❌ Kuch nahi mila. Naam theek likh kar dobara try karo.');
        const details =
            `🎵 📥 *TC VIDEO DETAILS* 🎵\n` +
            `📌 *Title:* ${item.title}\n` +
            (item.duration ? `⏱️ *Duration:* ${item.duration}\n` : '') +
            `🔗 *Link:* ${item.url}\n` +
            `✨ *POWERED BY ASHU MD* ✨`;
        try {
            const dl = await withTimeout(mediaDl.downloadVideo(item.url, 480), DOWNLOAD_BUDGET_MS, 'DOWNLOAD_TIMEOUT');
            const buffer = dl && dl.buffer;
            if (buffer && buffer.length > 5000 && buffer.length <= mediaDl.MAX_BYTES) {
                await conn.sendMessage(from, {
                    video: buffer,
                    mimetype: 'video/mp4',
                    caption: details
                }, { quoted: mek });
                return;
            }
            throw new Error('TOO_BIG_OR_EMPTY');
        } catch (e) {
            console.error('[TC] video download fail:', e.message);
            const caption = `🔞 Video download nahi ho saki, link ye raha:\n\n${details}`;
            if (item.thumb) {
                try {
                    await conn.sendMessage(from, { image: { url: item.thumb }, caption }, { quoted: mek });
                    return;
                } catch (_) { /* thumbnail fail — sirf text */ }
            }
            return ctx.reply(caption);
        }
    } catch (err) {
        console.error('[TC]', err.message);
        if (err.message === 'SEARCH_TIMEOUT') return ctx.reply('❌ Search timeout — thori der baad dobara try karo.');
        if (/^XN_HTTP_/.test(err.message)) return ctx.reply('❌ Search is waqt rok di gayi hai. Thori der baad dobara try karo.');
        return ctx.reply('❌ Search nahi ho saki. Thori der baad dobara try karo.');
    } finally {
        running.delete(guardKey);
    }
});

console.log('[TC] .tc command loaded (owner-only, private chat, 18+)');
