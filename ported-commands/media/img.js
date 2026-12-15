/**
 * .img <search> — Google-jaisi sahi photo search.
 * Google Custom Search (agar GOOGLE_CSE_KEY + GOOGLE_CSE_CX env hon)
 * -> Bing exact-phrase -> DuckDuckGo exact-phrase -> Wikimedia.
 * SAKHT rule: sirf wohi photo jayegi jiske TITLE mein search ke SAARE
 * lafz hon. Kamzor match kabhi nahi bhejte — galat bande ki photo
 * bhejne se behtar hai kam photos jayen. Caption mein title aata hai.
 */
const axios = require('axios');
const crypto = require('crypto');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const MAX_SEND = 8;
const STOP = new Set(['the', 'of', 'in', 'on', 'a', 'an', 'ka', 'ki', 'ke', 'ko', 'se', 'aur', 'and', 'for', 'with']);

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const stem = (t) => (t.length > 3 && t.endsWith('s') ? t.slice(0, -1) : t);
const tokensOf = (q) => norm(q).split(' ').filter(t => t.length > 2 && !STOP.has(t)).map(stem);

// Relevance: tier1 = saare tokens title (ya title+url) mein.
// Bare title ("Imran Khan - IMDb") jiske URL mein koi token na ho -> bahar,
// yehi galat-bande wali photo hoti hai.
function rankRelevant(items, query) {
  const toks = tokensOf(query);
  if (!toks.length) return items;
  const qNorm = norm(query);
  return items.filter((it) => {
    const title = norm(it.title);
    const titleWords = title.split(' ').map(stem);
    const inTitle = toks.filter(t => titleWords.includes(t)).length;
    if (inTitle !== toks.length) return false;
    // Bare title ("Maryam Nawaz - IMDb") jiske URL mein koi token na ho
    // aksar galat bande ka hota hai — bahar.
    const bare = title.replace(/\s+(imdb|wikipedia|facebook|instagram|twitter|x|pinterest|youtube)$/, '') === qNorm
      && !toks.some(t => norm(String(it.url || '')).includes(t));
    return !bare;
  });
}

function dedupe(items) {
  const seenUrl = new Set(), seenTitle = new Set(), out = [];
  for (const it of items) {
    if (!it.url) continue;
    const u = String(it.url).replace(/([?&])utm_[^&]+&?/g, '$1').replace(/[?&]$/, '');
    let host = ''; try { host = new URL(u).hostname; } catch (_) { continue; }
    const tk = norm(it.title) + '|' + host;
    if (seenUrl.has(u) || (it.title && seenTitle.has(tk))) continue;
    seenUrl.add(u); if (it.title) seenTitle.add(tk);
    out.push({ ...it, url: u });
  }
  return out;
}

async function fromGoogle(q) {
  const key = process.env.GOOGLE_CSE_KEY, cx = process.env.GOOGLE_CSE_CX;
  if (!key || !cx) throw new Error('google cse env not set');
  const r = await axios.get('https://www.googleapis.com/customsearch/v1', {
    params: { key, cx, q: `"${q}"`, searchType: 'image', num: 10, safe: 'active', imgSize: 'large' },
    timeout: 15000, headers: { 'User-Agent': UA }
  });
  return ((r.data && r.data.items) || [])
    .filter(x => x.link)
    .map(x => ({ url: x.link, title: x.title || '' }));
}

async function fromDuckDuckGo(q) {
  const page = await axios.get('https://duckduckgo.com/', {
    params: { q: `"${q}"`, iax: 'images', ia: 'images' },
    timeout: 15000, headers: { 'User-Agent': UA }, responseType: 'text'
  });
  const m = String(page.data || '').match(/vqd=["']?([\d-]+)["']?/);
  if (!m) throw new Error('ddg token not found');
  const r = await axios.get('https://duckduckgo.com/i.js', {
    params: { l: 'us-en', o: 'json', q: `"${q}"`, vqd: m[1], f: ',,,,,', p: '1' },
    timeout: 15000, headers: { 'User-Agent': UA, Referer: 'https://duckduckgo.com/' }
  });
  return ((r.data && r.data.results) || [])
    .filter(x => x.image && (!x.width || x.width >= 250))
    .map(x => ({ url: x.image, title: x.title || '' }));
}

async function fromBing(q) {
  const r = await axios.get('https://www.bing.com/images/search', {
    params: { q: `"${q}"`, form: 'HDRSC2', first: 1, adlt: 'strict' },
    timeout: 20000,
    headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' },
    responseType: 'text'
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
  return out;
}

async function fromWikimedia(q) {
  const r = await axios.get('https://commons.wikimedia.org/w/api.php', {
    params: { action: 'query', generator: 'search', gsrsearch: q, gsrnamespace: 6, gsrlimit: 20,
      prop: 'imageinfo', iiprop: 'url|mime', iiurlwidth: 1000, format: 'json', origin: '*' },
    timeout: 15000, headers: { 'User-Agent': 'AshuMD-Bot/1.0 (WhatsApp bot image search)' }
  });
  const pages = (r.data && r.data.query && r.data.query.pages) || {};
  return Object.values(pages)
    .map(p => ({ p, i: p.imageinfo && p.imageinfo[0] }))
    .filter(x => x.i && /^image\/(jpeg|png|webp)/.test(x.i.mime || ''))
    .map(x => ({ url: x.i.thumburl || x.i.url, title: String(x.p.title || '').replace(/^File:/, '').replace(/\.[a-z]+$/i, '').replace(/_/g, ' ') }));
}

async function findImages(q) {
  const sources = [['google', fromGoogle], ['bing', fromBing], ['duckduckgo', fromDuckDuckGo], ['wikimedia', fromWikimedia]];
  let pool = [], used = [];
  for (const [name, fn] of sources) {
    try {
      const items = rankRelevant(dedupe(await fn(q)), q);
      if (items.length) { pool = dedupe([...pool, ...items]); used.push(name); }
      if (pool.length >= MAX_SEND) break;
    } catch (e) {
      console.log(`[IMG] ${name} failed:`, e.message);
    }
  }
  return { name: used.join('+') || null, items: pool };
}

async function download(url) {
  const r = await axios.get(url, {
    responseType: 'arraybuffer',
    timeout: 10000,
    maxContentLength: 8 * 1024 * 1024,
    headers: { 'User-Agent': UA, Accept: 'image/*,*/*' }
  });
  const buf = Buffer.from(r.data);
  const type = String(r.headers['content-type'] || '');
  const magic = buf.length > 12 && (
    (buf[0] === 0xFF && buf[1] === 0xD8) ||                       // jpeg
    (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E) ||   // png
    (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP'));
  if (!magic || (type && !type.startsWith('image/'))) throw new Error('not an image');
  if (buf.length < 15 * 1024) throw new Error('too small');
  return buf;
}

module.exports = {
  _findImages: findImages, _rankRelevant: rankRelevant,
  name: 'img',
  aliases: ['googleimage', 'image', 'imagesearch'],
  category: 'media',
  description: '🖼️ Search ke lehaz se sahi photos (8 tak)',
  usage: '.img <search term>',

  async execute(sock, msg, args, extra) {
    const { reply, react, from } = extra;
    try {
      if (!args.length) return reply('❌ Search term likho.\n\nExample: `.img Imran Khan`');

      const query = args.join(' ');
      await react('🔍');

      const { name, items } = await findImages(query);
      if (!items.length) {
        await react('❌');
        return reply(`❌ *${query}* ki koi sahi image nahi mili. Naam ke saath ek lafz aur jor kar try karo, masalan: \`.img ${query} pakistan\``);
      }

      let sent = 0;
      const sentHashes = new Set();
      for (const it of items) {
        if (sent >= MAX_SEND) break;
        try {
          const buf = await download(it.url);
          const hash = crypto.createHash('md5').update(buf).digest('hex');
          if (sentHashes.has(hash)) continue;
          sentHashes.add(hash);
          const title = String(it.title || '').trim().slice(0, 80);
          await sock.sendMessage(from, {
            image: buf,
            caption: `🖼️ *${query}* (${sent + 1}/${MAX_SEND})${title ? '\n' + title : ''}`
          }, { quoted: msg });
          sent++;
          await new Promise(r => setTimeout(r, 700));
        } catch (_) { /* is link ko skip karo */ }
      }

      if (!sent) {
        await react('❌');
        return reply('❌ Images mili lekin download nahi ho saki. Dobara try karo.');
      }
      console.log(`[IMG] "${query}" -> ${sent} images via ${name}`);
      await react('✅');
    } catch (error) {
      console.error('Image search error:', error.message);
      await reply(`❌ Error: ${error.message}`);
      await react('❌');
    }
  }
};
