// plugins/xhmaster.js — .xhmaster <actor/search name>
// xHamster (18+) public search. OWNER-ONLY aur sirf private chat mein —
// group/channel mein kabhi nahi. Pehla result video ki surat mein bhejne ki
// koshish hoti hai; na ho sake to top 5 results ki list links ke saath.
const { cmd } = require('../arslan');
const config = require('../config');
const mediaDl = require('../lib/media-dl');

const BOT = () => config.BOT_NAME || '᯽𝐀𝐒𝐇𝐔-𝐌𝐃᯽';
const SEARCH_TIMEOUT_MS = 20000;
const DOWNLOAD_BUDGET_MS = 180000;
const running = new Set();
const BLOCKED = /\b(underage|under\s*age|minor|child|children|kid|kids|teen|teens|schoolgirl|schoolboy|loli|shota|preteen|young\s*teen|\d{1,2}\s*(yo|y\.?o\.?|years?\s*old))\b/i;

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

// Search page HTML se results nikaalo (offline fixture se test ho sakta hai).
function parseResults(html) {
    const out = [];
    const seen = new Set();
    const blocks = String(html || '').split('video-thumb video-thumb--type-video').slice(1);
    for (const b of blocks) {
        const href = (b.match(/href="(https:\/\/xhamster\.com\/videos\/[^"]+)"/) || [])[1];
        if (!href || seen.has(href)) continue;
        const title = decodeEntities((b.match(/<img[^>]+alt="([^"]*)"/) || [])[1] ||
            (b.match(/video-thumb-info__name[^>]+title="([^"]*)"/) || [])[1] || 'Video');
        const thumb = (b.match(/<img[^>]+src="([^"]+)"/) || [])[1] || null;
        const dur = (b.match(/data-role="video-duration"[\s\S]{0,200}?(\d{1,2}:\d{2}(?::\d{2})?)/) || [])[1] || '';
        seen.add(href);
        out.push({ title, url: href, thumb, duration: dur });
        if (out.length >= 10) break;
    }
    return out;
}

async function searchXhamster(query) {
    const url = 'https://xhamster.com/search/' + encodeURIComponent(query);
    const res = await withTimeout(fetch(url, {
        headers: {
            'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
            'accept-language': 'en-US,en;q=0.9'
        },
        redirect: 'follow'
    }), SEARCH_TIMEOUT_MS, 'SEARCH_TIMEOUT');
    if (!res.ok) throw new Error('XH_HTTP_' + res.status);
    return parseResults(await res.text());
}

cmd({
    pattern: 'xhmaster',
    alias: ['xh', 'xhamster'],
    desc: 'xHamster search (18+, owner only, private chat)',
    category: 'download',
    ownerOnly: true,
    react: '🔞',
    use: '.xhmaster <actor name>',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const from = String(ctx.from || '');
    if (ctx.isGroup || from.endsWith('@g.us') || from.endsWith('@newsletter')) {
        return ctx.reply('🔞 Ye command sirf private chat mein chalti hai. Apne number par khud ko message karke wahan use karo.');
    }
    const query = String(ctx.q || ctx.text || '').trim();
    if (!query) {
        return ctx.reply(
            `🔞 *${BOT()} XHMASTER (18+)*\n\n` +
            'Use: .xhmaster <actor name>\n' +
            'Example: .xhmaster mia khalifa\n\n' +
            'Search karke video yahin private chat mein bhej dunga.'
        );
    }
    if (BLOCKED.test(query)) return ctx.reply('❌ Is search ki ijazat nahi hai.');
    const guardKey = String(ctx.senderNumber || ctx.sender || from);
    if (running.has(guardKey)) return ctx.reply('⏳ Pehli .xhmaster abhi chal rahi hai, intezaar karo.');
    running.add(guardKey);
    try {
        await ctx.reply(`🔞 *${query}* search kar raha hoon…`);
        const results = await searchXhamster(query);
        if (!results.length) return ctx.reply('❌ Kuch nahi mila. Naam theek likh kar dobara try karo.');
        const top = results[0];
        // Pehle result ki asal video bhejne ki koshish (existing downloader se).
        try {
            const dl = await withTimeout(mediaDl.downloadVideo(top.url, 480), DOWNLOAD_BUDGET_MS, 'DOWNLOAD_TIMEOUT');
            const buffer = dl && dl.buffer;
            if (buffer && buffer.length > 5000 && buffer.length <= mediaDl.MAX_BYTES) {
                await conn.sendMessage(from, {
                    video: buffer,
                    mimetype: 'video/mp4',
                    caption: `🔞 *${top.title}*${top.duration ? `\n⏱️ ${top.duration}` : ''}\n🔗 ${top.url}`
                }, { quoted: mek });
                return;
            }
        } catch (e) {
            console.error('[XHMASTER] video download fail, list bhej raha hoon:', e.message);
        }
        // Fallback: top 5 list thumbnail ke saath.
        const list = results.slice(0, 5).map((r, i) =>
            `${i + 1}. *${r.title}*${r.duration ? ` (${r.duration})` : ''}\n${r.url}`).join('\n\n');
        const caption = `🔞 *${query}* — top results:\n\n${list}`;
        if (top.thumb) {
            try {
                await conn.sendMessage(from, { image: { url: top.thumb }, caption }, { quoted: mek });
                return;
            } catch (_) { /* thumbnail fail — sirf text */ }
        }
        return ctx.reply(caption);
    } catch (err) {
        console.error('[XHMASTER]', err.message);
        if (err.message === 'SEARCH_TIMEOUT') return ctx.reply('❌ Search timeout — thori der baad dobara try karo.');
        if (/^XH_HTTP_/.test(err.message)) return ctx.reply('❌ xHamster ne is waqt search rok di hai. Thori der baad dobara try karo.');
        return ctx.reply('❌ Search nahi ho saki. Thori der baad dobara try karo.');
    } finally {
        running.delete(guardKey);
    }
});

console.log('[XHMASTER] .xhmaster command loaded (owner-only, private chat, 18+)');
