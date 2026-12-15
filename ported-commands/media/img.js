/**
 * .img <search> — sahi photo search, kabhi khaali haath nahi.
 *
 * v7 fix (2026-12-16): purani v5 sequential thi (Google -> Bing 20s ->
 * DDG 30s -> Wiki) aur SAKHT all-words-in-title filter tha. Railway
 * (datacenter IP) par Bing/DDG aksar block/captcha dete hain, phir sirf
 * Wikimedia bachta tha jiske titles ("Maryam Zamani Masjid") strict
 * filter se kat jate the -> "koi image nahi mili" / minutes tak khamoshi.
 *
 * Ab: saare sources PARALLEL race, har ek 8s cap. Tiered relevance:
 *   T1 saare lafz title mein (bare "Naam - IMDb" style bahar)
 *   T2 saare lafz title+URL mila kar, ya aadhe se zyada title mein
 *   T3 sab se lamba (distinctive) lafz title/URL mein — sirf tab jab
 *      T1+T2 khaali hon, taake results hote hue kabhi khaali na jaye
 *      lekin bilkul be-rabt photo bhi na jaye.
 * Exact-phrase wave khaali ho to plain-query wave bhi chalti hai
 * (tier filter be-rabt results phir bhi rokta hai).
 * Downloads parallel batches mein, caption mein asal title.
 * Error mein chhota diagnostic code: B=Bing D=DDG W=Wiki G=Google,
 * number = raw results, x = block/error. Detail [IMG] logs mein.
 */
const axios = require('axios');
const crypto = require('crypto');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const MAX_SEND = 8;
const MAX_CANDIDATES = 24;      // download try karne ki had
const SOURCE_TIMEOUT = 8000;    // har source, parallel
const DL_TIMEOUT = 6000;
const STOP = new Set(['the', 'of', 'in', 'on', 'a', 'an', 'ka', 'ki', 'ke', 'ko', 'se', 'aur', 'and', 'for', 'with']);

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const stem = (t) => (t.length > 3 && t.endsWith('s') ? t.slice(0, -1) : t);
const tokensOf = (q) => norm(q).split(' ').filter(t => t.length > 2 && !STOP.has(t)).map(stem);
const wordsOf = (s) => norm(s).split(' ').filter(Boolean).map(stem);

function scoreItem(it, toks, qNorm) {
  const titleWords = wordsOf(it.title);
  let urlWords = [];
  try { urlWords = wordsOf(decodeURIComponent(String(it.url || '')).replace(/[-_/+.]+/g, ' ')); } catch (_) {}
  const inTitle = toks.filter(t => titleWords.includes(t)).length;
  const inAny = toks.filter(t => titleWords.includes(t) || urlWords.includes(t)).length;
  // Bare title ("Maryam Nawaz - IMDb") jiske URL mein koi lafz na ho
  // aksar galat bande ka hota hai — T1 se bahar.
  const bare = norm(it.title).replace(/\s+(imdb|wikipedia|facebook|instagram|twitter|x|pinterest|youtube)$/, '') === qNorm
    && !toks.some(t => norm(String(it.url || '')).includes(t));
  const longest = toks.reduce((a, b) => (b.length > a.length ? b : a), '');
  let tier = 0;
  if (!bare && inTitle === toks.length) tier = 1;
  else if (!bare && inAny === toks.length) tier = 2;
  else if (inTitle >= Math.ceil(toks.length / 2) && inTitle > 0) tier = 2;
  else if (longest && (titleWords.includes(longest) || urlWords.includes(longest))) tier = 3;
  return { ...it, _tier: tier, _score: inTitle * 2 + inAny };
}

// T1 pehle, phir T2; T3 sirf tab jab upar wale khaali hon.
// Results hote hue khaali kabhi nahi (T3 = distinctive lafz lazmi).
function rankTiered(items, query) {
  const toks = tokensOf(query);
  if (!toks.length) return items.map(it => ({ ...it, _tier: 1, _score: 0 }));
  const qNorm = norm(query);
  const scored = items.map(it => scoreItem(it, toks, qNorm)).filter(it => it._tier > 0);
  const byScore = (a, b) => b._score - a._score;
  const t1 = scored.filter(i => i._tier === 1).sort(byScore);
  const t2 = scored.filter(i => i._tier === 2).sort(byScore);
  if (t1.length + t2.length) return [...t1, ...t2];
  return scored.filter(i => i._tier === 3).sort(byScore);
}

function dedupe(items) {
  const seenUrl = new Set(), seenTitle = new Set(), out = [];
  for (const it of items) {
    if (!it.url) continue;
    const u = String(it.url).replace(/([?&])utm_[^&]+&?/g, '$1').replace(/[?&]$/, '');
    let host = ''; try { host = new URL(u).hostname; } catch (_) { continue; }
    if (!/^https?:$/.test(new URL(u).protocol)) continue;
    const tk = norm(it.title) + '|' + host;
    if (seenUrl.has(u) || (it.title && seenTitle.has(tk))) continue;
    seenUrl.add(u); if (it.title) seenTitle.add(tk);
    out.push({ ...it, url: u });
  }
  return out;
}

const HEADERS = { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9', Accept: 'text/html,application/json,*/*' };

async function fromGoogle(q) {
  const key = process.env.GOOGLE_CSE_KEY, cx = process.env.GOOGLE_CSE_CX;
  if (!key || !cx) return null; // env nahi = source skip, error nahi
  const r = await axios.get('https://www.googleapis.com/customsearch/v1', {
    params: { key, cx, q: `"${q}"`, searchType: 'image', num: 10, safe: 'active', imgSize: 'large' },
    timeout: SOURCE_TIMEOUT, headers: HEADERS
  });
  return ((r.data && r.data.items) || []).filter(x => x.link).map(x => ({ url: x.link, title: x.title || '' }));
}

async function fromDuckDuckGo(q, exact) {
  const query = exact ? `"${q}"` : q;
  const page = await axios.get('https://duckduckgo.com/', {
    params: { q: query, iax: 'images', ia: 'images' },
    timeout: SOURCE_TIMEOUT, headers: HEADERS, responseType: 'text'
  });
  const m = String(page.data || '').match(/vqd=["']?([\d-]+)["']?/);
  if (!m) throw new Error('ddg token not found (block?)');
  const r = await axios.get('https://duckduckgo.com/i.js', {
    params: { l: 'us-en', o: 'json', q: query, vqd: m[1], f: ',,,,,', p: '1' },
    timeout: SOURCE_TIMEOUT, headers: { ...HEADERS, Referer: 'https://duckduckgo.com/' }
  });
  // i.js content-type application/x-javascript deta hai — axios kabhi
  // string hi de deta hai, is liye khud parse karo
  const data = typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
  return ((data && data.results) || [])
    .filter(x => x.image && (!x.width || x.width >= 250))
    .map(x => ({ url: x.image, title: x.title || '' }));
}

async function fromBing(q, exact) {
  const r = await axios.get('https://www.bing.com/images/search', {
    params: { q: exact ? `"${q}"` : q, form: 'HDRSC2', first: 1, adlt: 'strict' },
    timeout: SOURCE_TIMEOUT, headers: HEADERS, responseType: 'text'
  });
  const html = String(r.data || '').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  const out = [];
  const re = /\sm="(\{.+?\})"\s/g;
  let m;
  while ((m = re.exec(html)) && out.length < 60) {
    try {
      const j = JSON.parse(m[1]);
      if (j.murl) out.push({ url: String(j.murl).replace(/\\\//g, '/'), title: j.t || '' });
    } catch (_) {}
  }
  if (!out.length && /captcha|verify you are human|unusual traffic/i.test(html)) throw new Error('bing captcha/block');
  return out;
}

async function fromWikimedia(q) {
  const r = await axios.get('https://commons.wikimedia.org/w/api.php', {
    params: { action: 'query', generator: 'search', gsrsearch: q, gsrnamespace: 6, gsrlimit: 20,
      prop: 'imageinfo', iiprop: 'url|mime', iiurlwidth: 1000, format: 'json', origin: '*' },
    timeout: SOURCE_TIMEOUT, headers: { 'User-Agent': 'AshuMD-Bot/1.0 (WhatsApp bot image search)' }
  });
  const data = typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
  const pages = (data && data.query && data.query.pages) || {};
  return Object.values(pages)
    .map(p => ({ p, i: p.imageinfo && p.imageinfo[0] }))
    .filter(x => x.i && /^image\/(jpeg|png|webp)/.test(x.i.mime || ''))
    .map(x => ({ url: x.i.thumburl || x.i.url, title: String(x.p.title || '').replace(/^File:/, '').replace(/\.[a-z]+$/i, '').replace(/_/g, ' ') }));
}

// Ek wave: saare sources parallel. diag: {B:'47'|'x403'|'0', ...}
async function runWave(q, exact, diag) {
  const defs = [
    ['G', 'google', () => fromGoogle(q)],
    ['B', 'bing', () => fromBing(q, exact)],
    ['D', 'duckduckgo', () => fromDuckDuckGo(q, exact)],
    ['W', 'wikimedia', () => fromWikimedia(q)],
  ];
  const settled = await Promise.allSettled(defs.map(async ([code, name, fn]) => {
    const t0 = Date.now();
    try {
      const items = await fn();
      if (items === null) { diag[code] = '-'; console.log(`[IMG] ${name} skip (env nahi)`); return []; }
      diag[code] = String(items.length);
      console.log(`[IMG] ${name}${exact ? '' : ' (plain)'} raw=${items.length} ${Date.now() - t0}ms`);
      return items;
    } catch (e) {
      const status = e.response && e.response.status;
      diag[code] = 'x' + (status || (e.code === 'ECONNABORTED' ? 'timeout' : 'err'));
      console.log(`[IMG] ${name}${exact ? '' : ' (plain)'} FAILED ${diag[code]}: ${e.message} (${Date.now() - t0}ms)`);
      throw e;
    }
  }));
  const raw = [];
  for (const s of settled) if (s.status === 'fulfilled') raw.push(...s.value);
  return dedupe(raw);
}

async function findImages(q) {
  const diag = {};
  let raw = await runWave(q, true, diag);
  let items = rankTiered(raw, q);
  console.log(`[IMG] "${q}" wave1 raw=${raw.length} kept=${items.length} tiers=${items.slice(0, MAX_SEND).map(i => i._tier).join(',')}`);
  if (!items.length) {
    // Exact-phrase par sab block/khaali — plain query dobara, tier filter phir bhi lagega
    const diag2 = {};
    raw = await runWave(q, false, diag2);
    items = rankTiered(raw, q);
    console.log(`[IMG] "${q}" wave2(plain) raw=${raw.length} kept=${items.length}`);
    for (const k of Object.keys(diag2)) if (diag[k] === '0' || String(diag[k]).startsWith('x')) diag[k] = diag2[k];
  }
  const code = ['B', 'D', 'W', 'G'].map(k => k + (diag[k] ?? '?')).join(' ');
  return { items: items.slice(0, MAX_CANDIDATES), diag: code, rawCount: raw.length };
}

async function download(url) {
  const r = await axios.get(url, {
    responseType: 'arraybuffer',
    timeout: DL_TIMEOUT,
    maxContentLength: 8 * 1024 * 1024,
    headers: { 'User-Agent': UA, Accept: 'image/jpeg,image/png,image/webp,*/*;q=0.8', Referer: 'https://www.google.com/' }
  });
  const buf = Buffer.from(r.data);
  const type = String(r.headers['content-type'] || '');
  const magic = buf.length > 12 && (
    (buf[0] === 0xFF && buf[1] === 0xD8) ||                       // jpeg
    (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E) ||   // png
    (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP'));
  if (!magic) throw new Error('not jpeg/png/webp (' + (type || '?') + ')');
  if (buf.length < 8 * 1024) throw new Error('too small');
  return buf;
}

module.exports = {
  _findImages: findImages, _rankTiered: rankTiered, _download: download,
  name: 'img',
  aliases: ['googleimage', 'image', 'imagesearch'],
  category: 'media',
  description: '🖼️ Search ke lehaz se sahi photos (8 tak)',
  usage: '.img <search term>',

  async execute(sock, msg, args, extra) {
    const { reply, react, from } = extra;
    const safeReact = async (e) => { try { await react(e); } catch (_) {} };
    try {
      if (!args.length) return reply('❌ Search term likho.\n\nExample: `.img Imran Khan`');
      const query = args.join(' ');
      await safeReact('🔍');
      const t0 = Date.now();

      const { items, diag } = await findImages(query);
      if (!items.length) {
        await safeReact('❌');
        return reply(`❌ *${query}* ki image nahi mili. Dobara try karo ya naam ke saath ek lafz aur joro.\n(code: ${diag})`);
      }

      // Parallel download batches — pehle 8 sahi buffers tayyar, phir send
      const ready = [];
      const seenHash = new Set();
      let dlFail = 0;
      for (let i = 0; i < items.length && ready.length < MAX_SEND; i += 6) {
        const batch = items.slice(i, i + 6);
        const settled = await Promise.allSettled(batch.map(async (it) => ({ it, buf: await download(it.url) })));
        for (const s of settled) {
          if (ready.length >= MAX_SEND) break;
          if (s.status !== 'fulfilled') { dlFail++; continue; }
          const hash = crypto.createHash('md5').update(s.value.buf).digest('hex');
          if (seenHash.has(hash)) continue;
          seenHash.add(hash);
          ready.push(s.value);
        }
      }
      console.log(`[IMG] "${query}" candidates=${items.length} downloaded=${ready.length} dlFail=${dlFail} ${Date.now() - t0}ms code=${diag}`);

      if (!ready.length) {
        await safeReact('❌');
        return reply(`❌ Images mili lekin download nahi ho saki. Dobara try karo.\n(code: ${diag} DLx${dlFail})`);
      }

      let sent = 0;
      for (const { it, buf } of ready) {
        try {
          const title = String(it.title || '').trim().slice(0, 80);
          await sock.sendMessage(from, {
            image: buf,
            caption: `🖼️ *${query}* (${sent + 1}/${ready.length})${title ? '\n' + title : ''}`
          }, { quoted: msg });
          sent++;
          await new Promise(r => setTimeout(r, 500));
        } catch (e) { console.log(`[IMG] send fail: ${e.message}`); }
      }
      console.log(`[IMG] "${query}" sent=${sent}/${ready.length} total ${Date.now() - t0}ms`);
      if (!sent) {
        await safeReact('❌');
        return reply(`❌ Photo bhejna fail ho gaya. Dobara try karo.\n(code: ${diag} SENDx)`);
      }
      await safeReact('✅');
    } catch (error) {
      console.error('[IMG] error:', error.message);
      try { await reply(`❌ Image search fail. Dobara try karo.\n(code: ERR ${String(error.message).slice(0, 40)})`); } catch (_) {}
      await safeReact('❌');
    }
  }
};
