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
        if (out.length >= 30) break;
    }
    return out;
}

const STOP = new Set(['video','videos','sex','tiktok','viral','the','and','for','with','full','hd','new','hot','desi']);
function termsOf(query) {
    return String(query||'').toLowerCase().replace(/[^a-z0-9 ]/g,' ').split(/\s+/)
        .filter(t => t.length >= 3 && !STOP.has(t));
}
function wordsOf(s) {
    return decodeEntities(s).toLowerCase().replace(/[^a-z0-9 ]/g,' ').split(/\s+/).filter(Boolean);
}
function wordMatch(word, term) {
    return word === term || (term.length>=4 && word.startsWith(term)) || (word.length>=4 && term.startsWith(word));
}
// Multi-word naam: lafz title mein SAATH SAATH (adjacent) hon, ya jura hua
// naam (misswow) title/URL slug mein ho. Bikhre hue lafz (miss ... wow)
// match NAHI hain — woh kisi aur ki video hoti hai.
function exactPhraseMatch(title, url, query) {
    const phrase = wordsOf(query).filter(w => !STOP.has(w));
    if (phrase.length < 2) return false;
    const words = wordsOf(title);
    for (let i = 0; i + phrase.length <= words.length; i++) {
        if (phrase.every((term, j) => wordMatch(words[i+j], term))) return true;
    }
    const joined = phrase.join('');
    if (words.join('').includes(joined)) return true;
    const slug = String(url||'').toLowerCase().replace(/[^a-z0-9]/g,'');
    return slug.includes(joined);
}
function scoreTitle(title, query) {
    const terms = termsOf(query);
    if (!terms.length) return 0;
    const t = ' ' + String(title||'').toLowerCase().replace(/[^a-z0-9 ]/g,' ') + ' ';
    const words = t.trim().split(/\s+/);
    let matched = 0;
    for (const term of terms) {
        // pakistan -> pakistani, india -> indian jaisi shaklein bhi match hon
        if (words.some(w => w === term || (term.length>=4 && w.startsWith(term)) || (w.length>=4 && term.startsWith(w)))) matched++;
    }
    if (!matched) return 0;
    let score = matched * 10;
    if (matched === terms.length) score += 15;              // saare lafz mil gaye
    if (t.includes(' ' + terms.join(' ') + ' ')) score += 20; // pura naam ek saath
    return score;
}
// Sirf wohi result bhejo jo query se waqai match kare; random kabhi nahi.
// Ek lafz: woh lafz (ya us ki shakal, pakistan/pakistani) title mein lazmi.
// Do+ lafz: pura naam ek saath (exact phrase) lazmi, bikhre lafz nahi chalenge.
function pickBest(results, query) {
    const terms = termsOf(query);
    const multi = wordsOf(query).filter(w => !STOP.has(w)).length >= 2;
    const ranked = (results||[])
        .filter(r => r && r.title && !BLOCKED.test(r.title))
        .filter(r => multi ? exactPhraseMatch(r.title, r.url, query)
                           : scoreTitle(r.title, query) >= Math.max(terms.length,1) * 10)
        .map(r => ({ r, score: scoreTitle(r.title, query) + (multi ? 50 : 0) }))
        .sort((a,b) => b.score - a.score);
    return ranked.length ? ranked[0].r : null;
}

async function searchPage(query, page) {
    // XNXX search path mein lafz + se jurte hain; %20 se relevance kharab hoti hai.
    const slug = termsOf(query).join('+') || encodeURIComponent(query);
    const base = 'https://www.xnxx.com/search/' + slug;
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

async function searchXnxx(query) {
    // Naam ki shaklein: asal naam + jura hua naam (miss wow -> misswow),
    // taake exact phrase wali video mil sake.
    const phrase = wordsOf(query).filter(w => !STOP.has(w));
    const variants = [query];
    if (phrase.length >= 2) variants.push(phrase.join(''));
    const jobs = [];
    for (const v of variants) for (const pg of [0,1]) jobs.push(searchPage(v, pg));
    const settled = await Promise.allSettled(jobs);
    const pool=[]; const seen=new Set(); let firstError=null;
    for (const r of settled) {
        if (r.status==='fulfilled') for (const i of r.value) if(!seen.has(i.url)){seen.add(i.url);pool.push(i);}
        else if (!firstError) firstError=r.reason;
    }
    if (!pool.length && firstError) throw firstError;
    return pool;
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
        const item = pickBest(results, query);
        if (!item) return ctx.reply('❌ Is naam ki video nahi mili. Jo naam likho ge bilkul usi naam ki video aayegi, random nahi bhej raha — naam theek likh kar dobara try karo.');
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

module.exports = { scoreTitle, pickBest, termsOf, parseQuery, exactPhraseMatch };
