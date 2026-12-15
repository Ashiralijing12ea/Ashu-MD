// plugins/song.js
// ᯽𝐀𝐒𝐇𝐔-𝐌𝐃᯽ — Song download: LOCAL yt-dlp engine (lib/media-dl.js) pehle.
// v7 fix (2026-12-16): purani public-API ladder (loader.to / y2mate /
// co.wuk.sh / yt-api / ryzen) hata di — live check mein sab dead/key-mangne
// wale mile (loader.to 403 api_key_required, yt-api 404, piped sign-in
// block, backend1 bina link). Local download block ho to wo ladder sirf
// minutes kha kar timeout deti thi, is liye "song nahi aa raha" lagta tha.
// Ab: top-3 search results ek-ek karke try, poora budget bandha hua,
// fail ho to foran short Urdu jawab + diagnostic code (SONG-xxxx),
// tafseel sirf [SONG] logs mein. Sirf env-configured Cobalt/AlyaChan
// (agar set hon) last-resort rehte hain.

const { cmd } = require('../arslan');
const config = require('../config');
const axios = require('axios');
const yts = require('yt-search');
const mediaDl = require('../lib/media-dl');

const BOT = () => config.BOT_NAME || '᯽𝐀𝐒𝐇𝐔-𝐌𝐃᯽';
const CONFIG = {
    searchBudgetMs: 30000,     // search is se zyada nahi rukegi
    downloadBudgetMs: 90000,   // saare candidates mila kar
    firstTryMs: 60000,         // pehla candidate zyada se zyada itna
    apiBudgetMs: 20000,        // configured API last-resort
    maxAudioSize: 100 * 1024 * 1024,
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const slog = (...a) => console.log('[SONG]', ...a);

function withTimeout(promise, ms, label) {
    let timer;
    const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(label || 'TIMEOUT')), Math.max(1, ms)); });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function cookiesInfo() {
    try {
        if (typeof mediaDl.cookiesStatus === 'function') return mediaDl.cookiesStatus();
    } catch (_) {}
    return { found: false, source: null, count: 0, reason: 'UNKNOWN' };
}

// Error ko short code + short Urdu jawab mein badlo. Lambi technical
// tafseel user ko nahi, sirf [SONG] log mein jati hai.
function classify(why) {
    const w = String(why || '');
    const cs = cookiesInfo();
    if (/TOO_LARGE|TOO_BIG|larger than max-filesize/i.test(w))
        return { code: 'SONG-BIG', msg: '❌ Audio bohat bari hai, chhota song try karo.' };
    if (/SEARCH_TIMEOUT|NO_RESULT/i.test(w))
        return { code: 'SONG-SEARCH', msg: '❌ Song nahi mila. Naam theek likh kar dobara try karo.' };
    if (/YTDLP_UNAVAILABLE|ENOENT|spawn/i.test(w))
        return { code: 'SONG-YTDLP', msg: '❌ Download engine (yt-dlp) server par nahi mila. Owner ko batao.' };
    if (/sign in to confirm|not a bot|login required|cookies|HTTP Error 4(03|29)|Requested format is not available|no playable/i.test(w)) {
        return cs.found
            ? { code: 'SONG-BLOCK', msg: '❌ YouTube server ko rok raha hai (cookies lagi hain, phir bhi block). Thori der baad try karo.' }
            : { code: 'SONG-NOCOOKIES', msg: `❌ YouTube server ko rok raha hai — cookies nahi lagi (${cs.reason || 'MISSING'}). Owner Railway mein YTDLP_COOKIES_B64 lagaye.` };
    }
    if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|getaddrinfo|Unable to download|network/i.test(w))
        return { code: 'SONG-NET', msg: '❌ Server se YouTube nahi khul raha (network). Thori der baad try karo.' };
    if (/DOWNLOAD_TIMEOUT|TIMEOUT/i.test(w))
        return { code: 'SONG-TIMEOUT', msg: '❌ Download mein bohat der lagi, ruk gaya. Dobara try karo — doosri baar cache se tez aa sakta hai.' };
    if (/SEND_FAILED/i.test(w))
        return { code: 'SONG-SEND', msg: '❌ Song download ho gaya lekin WhatsApp par bhejna fail hua. Dobara try karo.' };
    return { code: 'SONG-FAIL', msg: '❌ Song download nahi ho saka. Thori der baad dobara try karo.' };
}

// ── Sirf env-configured APIs (dead public ladder hata di) ──
function configuredApis(youtubeUrl) {
    const enc = encodeURIComponent(youtubeUrl);
    const apis = [];
    const cobaltUrl = String(process.env.COBALT_API_URL || '').trim();
    if (cobaltUrl) {
        try {
            const base = new URL(cobaltUrl);
            if (['https:', 'http:'].includes(base.protocol) && !base.username && !base.password) {
                base.pathname = '/'; base.search = ''; base.hash = '';
                const headers = { 'Accept': 'application/json', 'Content-Type': 'application/json' };
                if (process.env.COBALT_API_KEY) headers.Authorization = `Api-Key ${process.env.COBALT_API_KEY}`;
                apis.push({
                    name: 'Cobalt(configured)', method: 'POST', url: base.toString(), headers,
                    data: { url: youtubeUrl, downloadMode: 'audio', audioFormat: 'mp3', audioBitrate: '320' },
                    parse: d => ['tunnel', 'redirect'].includes(d?.status) && d?.url ? d.url : null
                });
            }
        } catch (_) { slog('COBALT_API_URL invalid, ignore'); }
    }
    if (process.env.ALYACHAN_API_KEY) {
        apis.push({
            name: 'AlyaChan', method: 'GET',
            url: `https://api.alyachan.pro/api/ytmp3?url=${enc}&apikey=${encodeURIComponent(process.env.ALYACHAN_API_KEY)}`,
            parse: d => d?.result?.url || d?.result?.downloadUrl || d?.data?.url || d?.url || null
        });
    }
    return apis;
}

async function downloadBuffer(audioUrl) {
    const res = await axios.get(audioUrl, {
        responseType: 'arraybuffer', timeout: 30000, maxRedirects: 10,
        maxContentLength: CONFIG.maxAudioSize,
        headers: { 'User-Agent': CONFIG.userAgent, 'Accept': 'audio/*, application/octet-stream, */*', 'Accept-Encoding': 'identity' }
    });
    const buf = Buffer.from(res.data);
    const ct = String(res.headers['content-type'] || '').toLowerCase();
    const head = buf.subarray(0, 80).toString('utf8').trim().toLowerCase();
    if (buf.length < 5000 || ct.includes('text/html') || ct.includes('application/json') ||
        head.startsWith('<!doctype') || head.startsWith('<html') || head.startsWith('{"error'))
        throw new Error('BAD_AUDIO_PAYLOAD');
    return buf;
}

async function configuredApiAudio(youtubeUrl) {
    const apis = configuredApis(youtubeUrl);
    if (!apis.length) return null;
    // Parallel race — jo pehle sahi audio de, wahi jeete.
    return Promise.any(apis.map(async (api) => {
        const cfg = { method: api.method, url: api.url, timeout: 10000, headers: { 'User-Agent': CONFIG.userAgent, ...(api.headers || {}) } };
        if (api.data) cfg.data = api.data;
        const link = api.parse((await axios(cfg)).data);
        if (!link) throw new Error(api.name + ': no link');
        const buffer = await downloadBuffer(link);
        slog('configured API winner:', api.name, buffer.length, 'bytes');
        return { buffer, ext: 'mp3', cached: 'api' };
    }));
}

// ── Search: top-3 candidates (pehla block ho to doosra try hota hai) ──
const searchCache = new Map();
async function searchSongs(query) {
    if (/youtube\.com|youtu\.be/i.test(query)) {
        try {
            const r = await withTimeout(yts(query), 4000, 'SEARCH_TIMEOUT');
            if (r?.videos?.[0]) return [r.videos[0]];
        } catch (_) { /* slow search — URL hi kaafi hai */ }
        return [{ url: query, title: 'YouTube Audio', timestamp: 'Unknown', author: { name: 'Unknown' } }];
    }
    const key = query.toLowerCase();
    const hit = searchCache.get(key);
    if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.videos;

    let videos = [];
    if (typeof mediaDl.searchYouTube === 'function') {
        videos = await withTimeout(mediaDl.searchYouTube(query), CONFIG.searchBudgetMs, 'SEARCH_TIMEOUT').catch(() => []);
    }
    if (!videos || !videos.length) {
        // Engine search na chale to seedha yt-search (12s cap)
        try {
            const r = await withTimeout(yts(query), 12000, 'SEARCH_TIMEOUT');
            videos = (r && r.videos) || [];
        } catch (_) { videos = []; }
    }
    videos = (videos || []).filter(v => v && v.url).slice(0, 3);
    if (!videos.length) throw new Error('SEARCH_TIMEOUT');
    searchCache.set(key, { at: Date.now(), videos });
    if (searchCache.size > 100) searchCache.delete(searchCache.keys().next().value);
    return videos;
}

cmd({
    pattern: 'song',
    alias: ['play', 'ytmp3', 'mp3', 'gana', 'music', 'audio'],
    desc: 'Download song audio',
    category: 'download',
    react: '🎵',
    use: '.play <song name>',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const query = (ctx.q || '').trim();
    if (!query) return ctx.reply(`🎵 *${BOT()} MUSIC*\n\nUse: .play song name\nExample: .play a song title`);

    const _t0 = Date.now();
    const cs = cookiesInfo();
    slog(`start qlen=${query.length} node=${process.versions.node} cookies=${cs.found ? `${cs.source}:${cs.count}` : 'none:' + (cs.reason || 'MISSING')} engine=${typeof mediaDl.downloadAudio === 'function' ? 'ok' : 'MISSING'}`);
    conn.sendMessage(ctx.from, { react: { text: '⏳', key: mek.key } }).catch(() => {});

    try {
        if (typeof mediaDl.downloadAudio !== 'function') throw new Error('YTDLP_UNAVAILABLE engine missing');

        // Disk cache: wahi gaana pehle aa chuka ho to search bhi skip.
        let pre = null;
        try {
            if (!/youtube\.com|youtu\.be/i.test(query) && typeof mediaDl.mediaCacheLookupQuery === 'function')
                pre = mediaDl.mediaCacheLookupQuery('audio', query);
        } catch (e) { slog('cache lookup fail:', e.message); }

        const candidates = pre ? [pre.video] : await searchSongs(query);
        const searchMs = Date.now() - _t0;
        slog(`search ok ${candidates.length} candidate(s) in ${searchMs}ms${pre ? ' (disk cache)' : ''}`);

        const video = candidates[0];
        const songCaption =
            `🎵 *${BOT()}*\n\n` +
            `📌 ${video.title}\n` +
            `🎤 ${video.author?.name || 'Unknown'}\n` +
            `⏱️ ${video.timestamp || 'Unknown'}\n\n` +
            `⬇️ Preparing audio…`;
        const thumbnail = video.thumbnail || video.image || video.thumbnails?.[0]?.url;
        const cardP = (async () => {
            try {
                if (thumbnail) await conn.sendMessage(ctx.from, { image: { url: thumbnail }, caption: songCaption }, { quoted: mek });
                else await conn.sendMessage(ctx.from, { text: songCaption }, { quoted: mek });
            } catch (e) {
                slog('card send fail:', e.message);
                try { await conn.sendMessage(ctx.from, { text: songCaption }, { quoted: mek }); } catch (_) {}
            }
        })();

        // Download: candidates ek-ek karke, poora budget bandha hua.
        // Pehla candidate block/age-gate ho to doosra aksar chal jata hai.
        const deadline = Date.now() + CONFIG.downloadBudgetMs;
        let acquired = null, usedVideo = video, lastWhy = '';
        if (pre) {
            acquired = { buffer: pre.buffer, ext: pre.ext, cached: 'disk' };
        } else {
            for (let i = 0; i < candidates.length; i++) {
                const remain = deadline - Date.now();
                if (remain < 8000) { lastWhy = lastWhy || 'DOWNLOAD_TIMEOUT'; break; }
                const cand = candidates[i];
                const slice = i === 0 ? Math.min(CONFIG.firstTryMs, remain) : remain;
                const _td = Date.now();
                slog(`try ${i + 1}/${candidates.length} url=${cand.url} slice=${slice}ms`);
                try {
                    acquired = await withTimeout(
                        mediaDl.downloadAudio(cand.url, { fallbackQuery: cand.title }),
                        slice, 'DOWNLOAD_TIMEOUT');
                    usedVideo = cand;
                    slog(`download ok candidate=${i + 1} bytes=${acquired.buffer?.length} ext=${acquired.ext} cached=${acquired.cached || 'miss'} in ${Date.now() - _td}ms`);
                    break;
                } catch (e) {
                    lastWhy = ((e.details || [e.message]).join(' | ')) || e.message;
                    slog(`candidate ${i + 1} fail in ${Date.now() - _td}ms:`, String(lastWhy).slice(0, 400));
                    // Engine hi missing / network band — agla candidate bhi waisa hi fail hoga
                    if (/YTDLP_UNAVAILABLE|ENOTFOUND|EAI_AGAIN/i.test(lastWhy)) break;
                    // IP bot-block + cookies hi nahi: har candidate par wahi block
                    // milega, ladder dobara chalana sirf der hai — foran jawab do.
                    if (/sign in to confirm|not a bot|login required/i.test(lastWhy) && !cookiesInfo().found) break;
                }
            }
            if (!acquired) {
                // Sirf configured API (env set ho to), short budget mein
                try {
                    acquired = await withTimeout(configuredApiAudio(candidates[0].url), CONFIG.apiBudgetMs, 'DOWNLOAD_TIMEOUT');
                } catch (e) { slog('configured API fail:', e.message); }
            }
        }
        if (!acquired || !acquired.buffer || acquired.buffer.length < 5000)
            throw Object.assign(new Error(lastWhy || 'LOCAL_DOWNLOAD_FAILED'), { details: [lastWhy] });

        await Promise.race([cardP, sleep(800)]);
        const buffer = acquired.buffer;
        const ext = String(acquired.ext || 'mp3').toLowerCase().replace(/[^a-z0-9]/g, '') || 'mp3';
        if (buffer.length > (mediaDl.MAX_BYTES || CONFIG.maxAudioSize)) throw new Error('TOO_LARGE');
        const finalTitle = String(usedVideo.title || 'ASHU MD-Song').replace(/[\\/:*?"<>|]/g, '').slice(0, 100) || 'ASHU MD-Song';
        const mimeMap = { mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac', opus: 'audio/ogg; codecs=opus', ogg: 'audio/ogg', webm: 'audio/webm', mkv: 'audio/mp4' };

        const _tu = Date.now();
        try {
            await conn.sendMessage(ctx.from, {
                audio: buffer,
                mimetype: mimeMap[ext] || 'audio/mpeg',
                fileName: `${finalTitle}.${ext}`,
                ptt: false
            }, { quoted: mek });
        } catch (e) {
            slog('send fail:', e.message);
            throw new Error('SEND_FAILED ' + e.message);
        }
        if (!pre) {
            try { if (typeof mediaDl.mediaCacheRememberQuery === 'function') mediaDl.mediaCacheRememberQuery('audio', query, usedVideo, { buffer, ext }); } catch (_) {}
        }
        slog(`done total=${Date.now() - _t0}ms search=${searchMs}ms upload=${Date.now() - _tu}ms bytes=${buffer.length} ext=${ext} cached=${acquired.cached || 'miss'}`);
        conn.sendMessage(ctx.from, { react: { text: '✅', key: mek.key } }).catch(() => {});
    } catch (error) {
        const why = ((error.details || [error.message]).join(' | ')) || error.message || 'unknown';
        const { code, msg } = classify(why + ' ' + (error.message || ''));
        slog(`ERROR code=${code} after=${Date.now() - _t0}ms why=${String(why).slice(0, 500)}`);
        conn.sendMessage(ctx.from, { react: { text: '❌', key: mek.key } }).catch(() => {});
        return ctx.reply(`${msg}\n🧾 Code: ${code} — dobara ho to ye code owner ko bhejo.`);
    }
});

console.log('[SONG] Song command loaded (v7: local engine, top-3 candidates, no dead API ladder)');
