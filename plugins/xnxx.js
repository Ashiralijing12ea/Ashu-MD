// plugins/xnxx.js — .xnxx <actor/search name>
// XNXX (18+) public search. OWNER-ONLY aur sirf private chat mein —
// group/channel mein kabhi nahi. Pehla result video ki surat mein bhejne ki
// koshish hoti hai; na ho sake to top 5 results ki list links ke saath.
const { cmd } = require('../arslan');
const config = require('../config');
const mediaDl = require('../lib/media-dl');

const BOT = () => config.BOT_NAME || '᯽𝐀𝐒𝐇𝐔-𝐌𝐃᯽';
const SEARCH_TIMEOUT_MS = 20000;
const DOWNLOAD_BUDGET_MS = 150000;
const VIDEOS_PER_CALL = 4;
const recentSent = new Map(); // guardKey+query -> Set of urls (har dafa alag videos)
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
// XNXX result blocks: <div class="thumb-block"> ... <a href="/video-...">
// <img src="..." alt="title"> ... <p class="metadata"> duration.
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

async function searchPage(query, page) {
    const base = 'https://www.xnxx.com/search/' + encodeURIComponent(query);
    const url = page > 0 ? base + '/' + page : base;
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

// Bara pool: pehle 3 pages, taake har dafa alag videos chun saken.
async function searchXnxx(query) {
    const settled = await Promise.allSettled([0, 1, 2].map(pg => searchPage(query, pg)));
    const pool = [];
    const seen = new Set();
    let firstError = null;
    for (const r of settled) {
        if (r.status === 'fulfilled') {
            for (const item of r.value) {
                if (!seen.has(item.url)) { seen.add(item.url); pool.push(item); }
            }
        } else if (!firstError) firstError = r.reason;
    }
    if (!pool.length && firstError) throw firstError;
    return pool;
}

function shuffle(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
}

// Pool se random chunav, haal hi mein bheji hui videos dobara nahi (jab tak pool ijazat de).
function pickFresh(pool, guardKey, query, count) {
    const key = guardKey + '|' + query.toLowerCase();
    let recent = recentSent.get(key);
    if (!recent) { recent = new Set(); recentSent.set(key, recent); }
    let candidates = shuffle(pool.filter(r => !recent.has(r.url)));
    if (candidates.length < count) { recent.clear(); candidates = shuffle(pool); }
    const picked = candidates.slice(0, count);
    for (const r of picked) recent.add(r.url);
    if (recent.size > 80) recent.clear();
    return picked;
}

cmd({
    pattern: 'xnxx',
    alias: ['xn'],
    desc: 'XNXX search (18+, owner only, private chat)',
    category: 'download',
    ownerOnly: true,
    react: '🔞',
    use: '.xnxx <actor name>',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const from = String(ctx.from || '');
    if (ctx.isGroup || from.endsWith('@g.us') || from.endsWith('@newsletter')) {
        return ctx.reply('🔞 Ye command sirf private chat mein chalti hai. Apne number par khud ko message karke wahan use karo.');
    }
    const query = String(ctx.q || ctx.text || '').trim();
    if (!query) {
        return ctx.reply(
            `🔞 *${BOT()} XNXX (18+)*\n\n` +
            'Use: .xnxx <actor name>\n' +
            'Example: .xnxx mia khalifa\n\n' +
            'Search karke video yahin private chat mein bhej dunga.'
        );
    }
    if (BLOCKED.test(query)) return ctx.reply('❌ Is search ki ijazat nahi hai.');
    const guardKey = String(ctx.senderNumber || ctx.sender || from);
    if (running.has(guardKey)) return ctx.reply('⏳ Pehli .xnxx abhi chal rahi hai, intezaar karo.');
    running.add(guardKey);
    try {
        await ctx.reply(`🔞 *${query}* search kar raha hoon, 3-4 videos bhejta hoon…`);
        const pool = await searchXnxx(query);
        if (!pool.length) return ctx.reply('❌ Kuch nahi mila. Naam theek likh kar dobara try karo.');
        const picked = pickFresh(pool, guardKey, query, VIDEOS_PER_CALL);
        let sent = 0;
        const failed = [];
        for (const item of picked) {
            try {
                const dl = await withTimeout(mediaDl.downloadVideo(item.url, 480), DOWNLOAD_BUDGET_MS, 'DOWNLOAD_TIMEOUT');
                const buffer = dl && dl.buffer;
                if (buffer && buffer.length > 5000 && buffer.length <= mediaDl.MAX_BYTES) {
                    await conn.sendMessage(from, {
                        video: buffer,
                        mimetype: 'video/mp4',
                        caption: `🔞 *${item.title}*${item.duration ? `\n⏱️ ${item.duration}` : ''}\n🔗 ${item.url}`
                    }, { quoted: mek });
                    sent++;
                    continue;
                }
                failed.push(item);
            } catch (e) {
                console.error('[XNXX] video download fail:', e.message);
                failed.push(item);
            }
        }
        if (failed.length) {
            const list = failed.map((r, i) =>
                `${i + 1}. *${r.title}*${r.duration ? ` (${r.duration})` : ''}\n${r.url}`).join('\n\n');
            const caption = sent
                ? `🔞 Baqi videos download nahi ho sakin, links ye rahe:\n\n${list}`
                : `🔞 *${query}* — top results:\n\n${list}`;
            const thumb = (failed[0] && failed[0].thumb) || null;
            if (!sent && thumb) {
                try {
                    await conn.sendMessage(from, { image: { url: thumb }, caption }, { quoted: mek });
                    return;
                } catch (_) { /* thumbnail fail — sirf text */ }
            }
            return ctx.reply(caption);
        }
    } catch (err) {
        console.error('[XNXX]', err.message);
        if (err.message === 'SEARCH_TIMEOUT') return ctx.reply('❌ Search timeout — thori der baad dobara try karo.');
        if (/^XN_HTTP_/.test(err.message)) return ctx.reply('❌ XNXX ne is waqt search rok di hai. Thori der baad dobara try karo.');
        return ctx.reply('❌ Search nahi ho saki. Thori der baad dobara try karo.');
    } finally {
        running.delete(guardKey);
    }
});

console.log('[XNXX] .xnxx command loaded (owner-only, private chat, 18+)');
