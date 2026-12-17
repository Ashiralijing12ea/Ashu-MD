/**
 * .img <search> — sahi photo search, har search par, kabhi khaali haath nahi.
 *
 * v8 fix (2026-12-16): user live: ".img mein Nawaz Sharif ki nahi de raha,
 * img har search par kaam karni chahiye" (pehle maryam nawaz / imran khan
 * galat bande ki photos bhi aayi theen).
 *
 * Root cause (live test se): v7 local par theek thi kyunki Bing chal raha
 * tha. Railway (datacenter IP) par Bing block/captcha aur DDG i.js ab har
 * query par 0 results deta hai (plain par bhi, token milne ke bawajood) —
 * peeche sirf Wikimedia Commons plain search bachta tha, jiske top results
 * "maryam nawaz" par "Maryam Zamani Masjid" type ke hain. Upar se v7 ka
 * T2 rule (aadhe lafz title mein) 2-lafz naam par 1 lafz se hi pass kar
 * deta tha, to galat banda (Maryam Zamani / Kulsoom Nawaz / Shehbaz
 * Sharif) sahi bande ki jagah chala jata tha, aur jab woh bhi na mile to
 * khaali jawab. Commons ka UA bhi Wikimedia policy ke hisab se adhoora tha
 * (datacenter IP par 403 ka risk).
 *
 * Ab datacenter-friendly sources PARALLEL race karte hain, taake Bing
 * block ho tab bhi sahi photo mile:
 *   B Bing exact-phrase      (residential par behtreen, Railway par block ho sakta hai)
 *   W Wikimedia Commons      intitle: har lafz + filetype:bitmap
 *                            ("maryam nawaz" -> asal Maryam Nawaz files,
 *                             Zamani Masjid bahar)
 *   P Wikipedia pageimages   exact article ki asal portrait photo sab se upar
 *   O Openverse              bina API key, titles saaf
 *   G Google CSE             sirf env key ho to
 * Deadline collector: 8+ achay candidates mil jayen to sust source ka
 * intezaar nahi; kuch na mile to stragglers ko 9s tak mauqa, phir plain
 * wave (Bing plain + Commons plain + DDG plain) — tier filter phir bhi.
 *
 * Wrong-person guard:
 *   T1 saare lafz title mein, phrase lagataar (contiguous), saaf
 *   T2 saare lafz title+URL mein / bare exact title / 3+ lafz par ek kam
 *   T3 distinctive lafz — SIRF tab jab T1+T2 khaali hon (never-empty)
 *   - Phrase se pehle koi aur Naam (capitalized, common lafz nahi):
 *     "Maryam Nawaz Sharif" query "nawaz sharif" par suspect, neeche.
 *   - Beech mein aur Naam: "Imran Riaz Khan" query "imran khan" par suspect.
 *   - Disambiguation: "Imran Khan (film actor)/(singer)" suspect.
 *   - 2-lafz naam par 1 lafz ab T2 nahi (v7 wala loophole band).
 *   - Logo/flag/icon titles neeche (query mein woh lafz na ho to).
 * "photo/pic/image" jaisay filler lafz search se hat jate hain
 * (".img nawaz sharif photo" bhi chale).
 * Downloads parallel batches mein, caption mein asal title.
 * Error mein chhota diagnostic code: B=Bing W=Commons P=Wikipedia
 * O=Openverse D=DDG G=Google, number = raw results, x = block/error.
 * Detail [IMG] logs mein.
 */
const axios = require('axios');
const crypto = require('crypto');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
// Wikimedia UA policy: naam + rabta URL lazmi, warna datacenter IP par 403
const WIKI_UA = 'AshuMD-Bot/1.0 (https://ahmadshahzadmd.vercel.app; WhatsApp bot image search)';
const MAX_SEND = 8;
const MAX_CANDIDATES = 24;      // download try karne ki had
const SOURCE_TIMEOUT = 8000;    // har source, parallel
const DL_TIMEOUT = 5000;
const STOP = new Set(['the', 'of', 'in', 'on', 'a', 'an', 'ka', 'ki', 'ke', 'ko', 'se', 'aur', 'and', 'for', 'with']);
const FILLER = new Set(['photo', 'photos', 'pic', 'pics', 'image', 'images', 'picture', 'pictures', 'tasveer', 'tasveerein']);
// Phrase se pehle ye lafz hon to woh "koi aur banda" nahi hai
const COMMON_PREFIX = new Set(['prime', 'minister', 'cm', 'pm', 'chief', 'former', 'ex', 'president',
  'chairman', 'chairperson', 'pakistan', 'punjab', 'sindh', 'mr', 'mrs', 'ms', 'dr', 'sir', 'madam',
  'the', 'of', 'and', 'for', 'with', 'against', 'by', 'in', 'on', 'to', 'from', 'at', 'late',
  'file', 'category', 'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august',
  'september', 'october', 'november', 'december']);
const DISAMBIG = new Set(['actor', 'actress', 'singer', 'musician', 'film', 'rapper', 'comedian', 'model']);
const JUNK = new Set(['logo', 'flag', 'icon', 'seal', 'emblem', 'park', 'signature', 'autograph', 'stamp',
  'tiktok', 'youtube', 'paperback', 'abebooks', 'funny', 'jobs']);

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const stem = (t) => (t.length > 3 && t.endsWith('s') ? t.slice(0, -1) : t);
const tokensOf = (q) => norm(q).split(' ').filter(t => t.length > 2 && !STOP.has(t) && !FILLER.has(t)).map(stem);
const wordsOf = (s) => norm(s).split(' ').filter(Boolean).map(stem);
// Asal title ke lafz (case ke saath) — Naam pehchanne ke liye
const rawWordsOf = (s) => String(s || '').replace(/[^A-Za-z0-9 ]+/g, ' ').split(' ').filter(Boolean);
const isNameWord = (w) => /^[A-Z][a-z]+$/.test(w || '') && !COMMON_PREFIX.has(norm(w));

function scoreItem(it, toks, qNorm) {
  const titleWords = wordsOf(it.title);
  let urlWords = [];
  try { urlWords = wordsOf(decodeURIComponent(String(it.url || '')).replace(/[-_/+.]+/g, ' ')); } catch (_) {}
  const inTitle = toks.filter(t => titleWords.includes(t)).length;
  const inAny = toks.filter(t => titleWords.includes(t) || urlWords.includes(t)).length;

  // Phrase lagataar kahan hai (title words mein)
  let phraseAt = -1;
  if (toks.length > 1) {
    outer: for (let i = 0; i + toks.length <= titleWords.length; i++) {
      for (let j = 0; j < toks.length; j++) if (titleWords[i + j] !== toks[j]) continue outer;
      phraseAt = i; break;
    }
  } else if (toks.length === 1 && titleWords.includes(toks[0])) phraseAt = titleWords.indexOf(toks[0]);

  // Wrong-person shak: phrase se pehle aur Naam, ya beech mein aur Naam,
  // ya "(film actor)" type disambiguation
  let suspect = false;
  if (toks.length > 1) {
    const raw = rawWordsOf(it.title);
    const rawNorm = raw.map(w => stem(norm(w)));
    let rawAt = -1;
    outer2: for (let i = 0; i + toks.length <= rawNorm.length; i++) {
      for (let j = 0; j < toks.length; j++) if (rawNorm[i + j] !== toks[j]) continue outer2;
      rawAt = i; break;
    }
    if (rawAt > 0 && isNameWord(raw[rawAt - 1])) suspect = true;
    if (phraseAt < 0 && inTitle === toks.length) {
      // Saare lafz hain lekin lagataar nahi — beech wala capitalized lafz
      // jo query mein nahi, woh aksar doosra banda hai (Imran Riaz Khan)
      const first = Math.min(...toks.map(t => titleWords.indexOf(t)));
      const last = Math.max(...toks.map(t => titleWords.indexOf(t)));
      for (let i = first + 1; i < last; i++) {
        if (!toks.includes(titleWords[i]) && isNameWord(raw[i])) { suspect = true; break; }
      }
    }
    const paren = String(it.title || '').match(/\(([^)]+)\)/g) || [];
    if (paren.some(p => wordsOf(p).some(w => DISAMBIG.has(w)))) suspect = true;
  }

  // Bare title ("Maryam Nawaz - IMDb" / sirf "maryam nawaz") aksar galat
  // bande ka hota hai — saaf T1 ke neeche, lekin bahar nahi (never-empty)
  const bare = norm(it.title).replace(/\s+(imdb|wikipedia|facebook|instagram|twitter|x|pinterest|youtube)$/, '') === qNorm
    && it.src !== 'P'; // Wikipedia exact article bare nahi, woh sab se pakka hai

  const longest = toks.reduce((a, b) => (b.length > a.length ? b : a), '');
  let tier = 0;
  if (inTitle === toks.length && phraseAt >= 0 && !suspect && !bare) tier = 1;
  else if (inTitle === toks.length && !suspect) tier = 2;               // bare / ghair-lagataar saaf
  else if (inAny === toks.length && !suspect) tier = 2;
  else if (toks.length >= 3 && inTitle >= toks.length - 1 && !suspect) tier = 2;
  else if (suspect && inTitle === toks.length) tier = 3;                // shak wala, sirf aakhir mein
  else if (longest && longest.length >= 4 && (titleWords.includes(longest) || urlWords.includes(longest))) tier = 3;

  let score = inTitle * 2 + inAny;
  if (norm(it.title) === qNorm) score += 10;                            // exact article/title
  if (phraseAt === 0) score += 3; else if (phraseAt > 0) score += 1;
  if (it.src === 'P') score += 2; else if (it.src === 'W' || it.src === 'O') score += 1;
  if (titleWords.some(w => JUNK.has(w) && !toks.includes(w))) score -= 6;
  if (suspect) score -= 8;
  if (/^\s*\./.test(String(it.title || ''))) if (tier) tier = 3; // ".cat" domain article, T1 nahi
  if (it.src === 'P' && toks.length === 1 && norm(it.title) !== qNorm) score -= 3;
  return { ...it, _tier: tier, _score: score, _suspect: suspect };
}

// T1 pehle, phir T2; T3 (shak wala / distinctive lafz) sirf tab jab upar
// wale khaali hon. Results hote hue khaali kabhi nahi.
function rankTiered(items, query) {
  const toks = tokensOf(query);
  if (!toks.length) return items.map(it => ({ ...it, _tier: 1, _score: 0 }));
  const qNorm = toks.join(' ');
  const scored = items.map(it => scoreItem(it, toks, qNorm)).filter(it => it._tier > 0);
  const byScore = (a, b) => b._score - a._score;
  const t1 = scored.filter(i => i._tier === 1).sort(byScore);
  const t2 = scored.filter(i => i._tier === 2).sort(byScore);
  if (t1.length + t2.length) return [...interleave(t1), ...interleave(t2)];
  return scored.filter(i => i._tier === 3).sort(byScore);
}

// Ek tier ke andar sources ko bari bari rakho: pehli 8 photos ek hi
// host se na hon (Wikimedia tez parallel downloads par 429 deta hai).
function interleave(items) {
  if (items.length < 3) return items;
  const order = ['B', 'N', 'Y', 'W', 'O', 'P', 'G', 'D'];
  const buckets = new Map(order.map(k => [k, []]));
  for (const it of items.slice(1)) (buckets.get(it.src) || buckets.set(it.src, []).get(it.src)).push(it);
  const out = [items[0]];
  let added = true;
  while (added) {
    added = false;
    for (const k of [...new Set([...order, ...buckets.keys()])]) {
      const b = buckets.get(k);
      if (b && b.length) { out.push(b.shift()); added = true; }
    }
  }
  return out;
}

function dedupe(items, query) {
  const seenUrl = new Set(), seenTitle = new Set(), seenFile = new Map(), out = [];
  for (const it of items) {
    if (!it.url) continue;
    const u = String(it.url).replace(/([?&])utm_[^&]+&?/g, '$1').replace(/[?&]$/, '');
    let parsed; try { parsed = new URL(u); } catch (_) { continue; }
    if (!/^https?:$/.test(parsed.protocol)) continue;
    const tk = norm(it.title) + '|' + parsed.hostname;
    // Ek hi file Commons/Wikipedia/Openverse teeno se aati hai — basename se dedupe
    const base = norm(decodeURIComponent(parsed.pathname.split('/').pop() || '').replace(/\.[a-z0-9]+$/i, '').replace(/^\d+px /, ''));
    const dupAt = base.length > 8 && seenFile.has(base) ? seenFile.get(base) : -1;
    if (seenUrl.has(u) || (it.title && seenTitle.has(tk))) continue;
    if (dupAt >= 0) {
      // Ek hi file do sources se: exact title / Wikipedia version rakho
      const old = out[dupAt], qn = query ? tokensOf(query).join(' ') : '';
      const better = (qn && norm(it.title) === qn && norm(old.title) !== qn)
        || (it.src === 'P' && old.src !== 'P');
      if (better) out[dupAt] = { ...it, url: u };
      continue;
    }
    seenUrl.add(u); if (it.title) seenTitle.add(tk);
    if (base.length > 8) seenFile.set(base, out.length);
    out.push({ ...it, url: u });
  }
  return out;
}

const HEADERS = { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9', Accept: 'text/html,application/json,*/*' };
// Search ke liye saaf query: filler lafz hata kar, asal lafz waisay ke waisay
const searchQuery = (q) => {
  const kept = String(q || '').split(/\s+/).filter(w => w && !FILLER.has(norm(w)));
  return kept.length ? kept.join(' ') : String(q || '');
};

async function fromGoogle(q) {
  const key = process.env.GOOGLE_CSE_KEY, cx = process.env.GOOGLE_CSE_CX;
  if (!key || !cx) return null; // env nahi = source skip, error nahi
  const r = await axios.get('https://www.googleapis.com/customsearch/v1', {
    params: { key, cx, q: `"${q}"`, searchType: 'image', num: 10, safe: 'active', imgSize: 'large' },
    timeout: SOURCE_TIMEOUT, headers: HEADERS
  });
  return ((r.data && r.data.items) || []).filter(x => x.link).map(x => ({ url: x.link, title: x.title || '', src: 'G' }));
}

async function fromDuckDuckGo(q) {
  // DDG i.js ab aksar 0 deta hai — sirf plain wave mein aakhri sahara
  const page = await axios.get('https://duckduckgo.com/', {
    params: { q, iax: 'images', ia: 'images' },
    timeout: SOURCE_TIMEOUT, headers: HEADERS, responseType: 'text'
  });
  const m = String(page.data || '').match(/vqd=["']?([\d-]+)["']?/);
  if (!m) throw new Error('ddg token not found (block?)');
  const r = await axios.get('https://duckduckgo.com/i.js', {
    params: { l: 'us-en', o: 'json', q, vqd: m[1], f: ',,,,,', p: '1' },
    timeout: SOURCE_TIMEOUT, headers: { ...HEADERS, Referer: 'https://duckduckgo.com/' }
  });
  const data = typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
  return ((data && data.results) || [])
    .filter(x => x.image && (!x.width || x.width >= 250))
    .map(x => ({ url: x.image, title: x.title || '', src: 'D' }));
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
      if (j.murl) out.push({ url: String(j.murl).replace(/\\\//g, '/'), title: j.t || '', src: 'B' });
    } catch (_) {}
  }
  if (!out.length && /captcha|verify you are human|unusual traffic/i.test(html)) throw new Error('bing captcha/block');
  return out;
}

async function fromCommons(q, intitle) {
  const toks = tokensOf(q);
  const gsr = intitle && toks.length
    ? toks.map(t => `intitle:${t}`).join(' ') + ' filetype:bitmap'
    : q;
  const r = await axios.get('https://commons.wikimedia.org/w/api.php', {
    params: { action: 'query', generator: 'search', gsrsearch: gsr, gsrnamespace: 6, gsrlimit: 20,
      prop: 'imageinfo', iiprop: 'url|mime', iiurlwidth: 800, format: 'json', origin: '*' },
    timeout: SOURCE_TIMEOUT, headers: { 'User-Agent': WIKI_UA }
  });
  const data = typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
  const pages = (data && data.query && data.query.pages) || {};
  return Object.values(pages)
    .sort((a, b) => (a.index || 99) - (b.index || 99))
    .map(p => ({ p, i: p.imageinfo && p.imageinfo[0] }))
    .filter(x => x.i && /^image\/(jpeg|png|webp)/.test(x.i.mime || ''))
    .map(x => ({ url: x.i.thumburl || x.i.url, src: 'W',
      title: String(x.p.title || '').replace(/^File:/, '').replace(/\.[a-z]+$/i, '').replace(/_/g, ' ') }));
}

async function fromWikipedia(q) {
  const r = await axios.get('https://en.wikipedia.org/w/api.php', {
    params: { action: 'query', generator: 'search', gsrsearch: q, gsrnamespace: 0, gsrlimit: 10,
      prop: 'pageimages', piprop: 'thumbnail', pithumbsize: 800, format: 'json', origin: '*' },
    timeout: SOURCE_TIMEOUT, headers: { 'User-Agent': WIKI_UA }
  });
  const data = typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
  const pages = (data && data.query && data.query.pages) || {};
  return Object.values(pages)
    .sort((a, b) => (a.index || 99) - (b.index || 99))
    .map(p => ({ url: p.thumbnail && p.thumbnail.source, title: p.title || '', src: 'P' }))
    .filter(x => x.url && !/\.svg(\.png)?($|\?)/i.test(x.url));
}

async function fromOpenverse(q) {
  const r = await axios.get('https://api.openverse.org/v1/images/', {
    params: { q, page_size: 20, license_type: 'all', filter_dead: false },
    timeout: SOURCE_TIMEOUT, headers: HEADERS
  });
  const data = typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
  return ((data && data.results) || [])
    .filter(x => x.url && (!x.width || x.width >= 250))
    .map(x => ({ url: x.url, title: x.title || '', src: 'O' }));
}


// ---- Extra sources (v9): Pinterest, Yahoo Images, key-less public APIs ----
// Ye sab Railway (datacenter IP) par bhi aksar chalte hain jab Bing block ho. Har ek apni jagah fail ho sakta hai —
// sab parallel hain, ek bhi chal jaye to kaafi hai. Download ke waqt magic-byte check har URL par hota hai.
async function fromPinterest(q) {
  const data = JSON.stringify({ options: { query: q, scope: 'pins', page_size: 30 }, context: {} });
  const r = await axios.get('https://www.pinterest.com/resource/BaseSearchResource/get/', {
    params: { source_url: '/search/pins/?q=' + encodeURIComponent(q), data },
    timeout: SOURCE_TIMEOUT, responseType: 'text',
    headers: { ...HEADERS, Accept: 'application/json, text/javascript, */*; q=0.01', 'X-Requested-With': 'XMLHttpRequest', 'X-Pinterest-AppState': 'active' }
  });
  const d = typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
  const res = (d && d.resource_response && d.resource_response.data && d.resource_response.data.results) || [];
  return res.map(x => {
    const im = x && x.images;
    const url = im && ((im.orig && im.orig.url) || (im['736x'] && im['736x'].url) || (im['474x'] && im['474x'].url));
    return { url, title: String(x.grid_title || x.title || x.description || '').trim(), src: 'N' };
  }).filter(x => x.url);
}

async function fromYahoo(q) {
  const r = await axios.get('https://images.search.yahoo.com/search/images', {
    params: { p: q, ei: 'UTF-8' }, timeout: SOURCE_TIMEOUT, headers: HEADERS, responseType: 'text'
  });
  return parseYahooHtml(String(r.data || ''));
}
function parseYahooHtml(html) {
  const out = [];
  const re = /<li[^>]+class="[^"]*\bises-?\b[^"]*"[^>]*data='(\{.+?\})'/g;
  const re2 = /data='(\{[^']*"iurl"[^']*\})'/g;
  for (const rx of [re, re2]) {
    let m;
    while ((m = rx.exec(html)) && out.length < 60) {
      try {
        const j = JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
        const url = j.iurl || j.ourl;
        if (url) out.push({ url, title: String(j.alt || j.title || '').replace(/<[^>]+>/g, '').trim(), src: 'Y' });
      } catch (_) {}
    }
    if (out.length) break;
  }
  if (!out.length) {
    // data-attr na mile to seedha mm.bing.net thumbnails (alt ke saath)
    const re3 = /<img[^>]+(?:data-src|src)="(https:\/\/tse\d?\.mm\.bing\.net\/th[^"]+)"[^>]*?(?:alt="([^"]*)")?/g;
    let m;
    while ((m = re3.exec(html)) && out.length < 40) out.push({ url: m[1].replace(/&amp;/g, '&'), title: (m[2] || '').trim(), src: 'Y' });
  }
  return out;
}

// JSON ke andar jahan bhi image URL ho nikaal lo (alag alag APIs ka shape alag hota hai)
function harvestImageUrls(node, out = [], depth = 0) {
  if (!node || depth > 6 || out.length > 80) return out;
  if (typeof node === 'string') {
    if (/^https?:\/\/\S+\.(jpe?g|png|webp)(\?\S*)?$/i.test(node) || /^https?:\/\/(i\.pinimg\.com|tse\d?\.mm\.bing\.net)\//i.test(node)) out.push(node);
    return out;
  }
  if (Array.isArray(node)) { for (const x of node) harvestImageUrls(x, out, depth + 1); return out; }
  if (typeof node === 'object') for (const k of Object.keys(node)) harvestImageUrls(node[k], out, depth + 1);
  return out;
}
async function fromApis(q) {
  const e = encodeURIComponent(q);
  const urls = [
    `https://api.siputzx.my.id/api/s/pinterest?query=${e}&type=image`,
    `https://api.siputzx.my.id/api/s/bimg?query=${e}`,
    ...String(process.env.IMG_API_URLS || '').split(',').map(x => x.trim()).filter(Boolean).map(x => x.replace('{q}', e))
  ];
  const settled = await Promise.allSettled(urls.map(u => axios.get(u, { timeout: SOURCE_TIMEOUT, headers: HEADERS })));
  const out = [];
  for (const s of settled) {
    if (s.status !== 'fulfilled') continue;
    const d = typeof s.value.data === 'string' ? (() => { try { return JSON.parse(s.value.data); } catch (_) { return null; } })() : s.value.data;
    for (const url of harvestImageUrls(d)) out.push({ url, title: '', src: 'A' });
  }
  return out;
}

// Deadline collector: saare sources parallel; achay candidates kaafi hon
// to sust source ka intezaar nahi, kuch na ho to deadline tak mauqa.
async function runWave(defs, query, diag, label) {
  const raw = [];
  let pending = defs.length;
  const jobs = defs.map(([code, name, fn]) => (async () => {
    const t0 = Date.now();
    try {
      const items = await fn();
      if (items === null) { diag[code] = '-'; console.log(`[IMG] ${name} skip (env nahi)`); return; }
      diag[code] = String(items.length);
      console.log(`[IMG] ${name}${label} raw=${items.length} ${Date.now() - t0}ms`);
      raw.push(...items);
    } catch (e) {
      const status = e.response && e.response.status;
      diag[code] = 'x' + (status || (e.code === 'ECONNABORTED' ? 'timeout' : 'err'));
      console.log(`[IMG] ${name}${label} FAILED ${diag[code]}: ${e.message} (${Date.now() - t0}ms)`);
    } finally { pending--; }
  })());
  const all = Promise.all(jobs);
  const t0 = Date.now();
  while (pending > 0) {
    const elapsed = Date.now() - t0;
    const kept = rankTiered(dedupe(raw, query), query).filter(i => i._tier <= 2).length;
    if (kept >= 12 && elapsed >= 2200) break;            // kaafi achay mil gaye
    if (kept >= MAX_SEND && elapsed >= 3500) break;
    if (kept > 0 && elapsed >= 6000) break;              // kuch hai, aur intezaar nahi
    if (elapsed >= 9000) break;                          // hard deadline
    await Promise.race([all, new Promise(r => setTimeout(r, 250))]);
  }
  if (pending > 0) console.log(`[IMG] wave${label} deadline par aage badhe, ${pending} source baqi (raw=${raw.length})`);
  return dedupe(raw, query);
}

async function findImages(query, opts = {}) {
  const q = searchQuery(query);
  const off = new Set(opts.disable || []); // test hook: Railway simulation (B band)
  const diag = {};
  const defs = [
    ['B', 'bing', () => fromBing(q, true)],
    ['W', 'commons', () => fromCommons(q, true)],
    ['P', 'wikipedia', () => fromWikipedia(q)],
    ['O', 'openverse', () => fromOpenverse(q)],
    ['G', 'google', () => fromGoogle(q)],
    ['N', 'pinterest', () => fromPinterest(q)],
    ['Y', 'yahoo', () => fromYahoo(q)],
  ].filter(([code]) => !off.has(code));
  let raw = await runWave(defs, q, diag, '');
  let items = rankTiered(raw, q);
  console.log(`[IMG] "${q}" wave1 raw=${raw.length} kept=${items.length} tiers=${items.slice(0, MAX_SEND).map(i => i._tier).join(',')}`);
  if (!items.length) {
    // Sab block/khaali — plain query dobara, tier filter phir bhi lagega
    const diag2 = {};
    const defs2 = [
      ['B', 'bing', () => fromBing(q, false)],
      ['W', 'commons', () => fromCommons(q, false)],
      ['D', 'duckduckgo', () => fromDuckDuckGo(q)],
      ['O', 'openverse', () => fromOpenverse(q)],
      ['N', 'pinterest', () => fromPinterest(q)],
      ['Y', 'yahoo', () => fromYahoo(q)],
      ['A', 'apis', () => fromApis(q)],
    ].filter(([code]) => !off.has(code));
    raw = await runWave(defs2, q, diag2, ' (plain)');
    items = rankTiered(raw, q);
    if (!items.length) {
      // Aakhri sahara: search engines (Pinterest/Yahoo/API) ne khud search ke hisab se rank kiya hai, title na ho to bhi do
      items = dedupe(raw, q).filter(it => ['N', 'Y', 'A'].includes(it.src)).map(it => ({ ...it, _tier: 2, _score: 0 }));
    }
    console.log(`[IMG] "${q}" wave2(plain) raw=${raw.length} kept=${items.length}`);
    for (const k of Object.keys(diag2)) if (!(k in diag) || diag[k] === '0' || String(diag[k]).startsWith('x')) diag[k] = diag2[k];
  }
  const code = ['B', 'W', 'P', 'O', 'D', 'G', 'N', 'Y', 'A'].filter(k => k in diag).map(k => k + diag[k]).join(' ');
  return { items: items.slice(0, MAX_CANDIDATES), diag: code, rawCount: raw.length };
}

async function download(url, retry = true) {
  const isWiki = /(^|\.)wikimedia\.org$/i.test((() => { try { return new URL(url).hostname; } catch (_) { return ''; } })());
  let r;
  const ctrl = new AbortController();
  const killer = setTimeout(() => ctrl.abort(), DL_TIMEOUT + 1000);
  try {
    r = await axios.get(url, {
      responseType: 'arraybuffer',
      timeout: DL_TIMEOUT,
      signal: ctrl.signal,
      maxContentLength: 8 * 1024 * 1024,
      headers: { 'User-Agent': isWiki ? WIKI_UA : UA, Accept: 'image/jpeg,image/png,image/webp,*/*;q=0.8', Referer: 'https://www.google.com/' }
    });
  } catch (e) {
    clearTimeout(killer);
    if (retry && e.response && e.response.status === 429) {
      await new Promise(res => setTimeout(res, 900));
      return download(url, false);
    }
    throw e;
  }
  clearTimeout(killer);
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
      for (let i = 0; i < items.length && ready.length < MAX_SEND; i += 12) {
        const batch = items.slice(i, i + 12);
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
