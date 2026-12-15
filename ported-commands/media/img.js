/**
 * .img <search> — Image search with automatic fallbacks
 * Bing -> Pinterest -> DuckDuckGo -> PrinceTech -> Wikimedia (jo pehle chale)
 * Pehla source chal gaya to baqi try nahi hote.
 */
const axios = require('axios');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const MAX_SEND = 8;

async function fromPinterest(q) {
  const { pinterestSearch } = require('../../lib/dl-v9');
  const res = await pinterestSearch(q, 'image');
  return res.map(r => r.image).filter(Boolean);
}

async function fromBing(q) {
  const r = await axios.get('https://www.bing.com/images/search', {
    params: { q, form: 'HDRSC2', first: 1, adlt: 'off' },
    timeout: 20000,
    headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' },
    responseType: 'text'
  });
  const html = String(r.data || '').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  const out = [];
  const re = /"murl":"(https?:[^"]+?)"/gi;
  let m;
  while ((m = re.exec(html)) && out.length < 30) out.push(m[1].replace(/\\\//g, '/'));
  return out;
}

async function fromPrince(q) {
  const key = process.env.PRINCE_API_KEY;
  if (!key) return [];   // key env mein na ho to ye source skip (baqi sources chalte hain)
  const r = await axios.get('https://api.princetechn.com/api/search/googleimage', {
    params: { apikey: key, query: q },
    timeout: 15000,
    headers: { 'User-Agent': UA }
  });
  const d = r.data;
  return d && d.success && Array.isArray(d.results) ? d.results : [];
}

async function fromDuckDuckGo(q) {
  const page = await axios.get('https://duckduckgo.com/', {
    params: { q, iax: 'images', ia: 'images' },
    timeout: 15000, headers: { 'User-Agent': UA }, responseType: 'text'
  });
  const m = String(page.data || '').match(/vqd=["']?([\d-]+)["']?/);
  if (!m) throw new Error('ddg token not found');
  const r = await axios.get('https://duckduckgo.com/i.js', {
    params: { l: 'us-en', o: 'json', q, vqd: m[1], f: ',,,,,', p: '1' },
    timeout: 15000, headers: { 'User-Agent': UA, Referer: 'https://duckduckgo.com/' }
  });
  return ((r.data && r.data.results) || []).map(x => x.image).filter(Boolean);
}

async function fromWikimedia(q) {
  const r = await axios.get('https://commons.wikimedia.org/w/api.php', {
    params: { action: 'query', generator: 'search', gsrsearch: q, gsrnamespace: 6, gsrlimit: 20,
      prop: 'imageinfo', iiprop: 'url|mime', iiurlwidth: 1000, format: 'json', origin: '*' },
    timeout: 15000, headers: { 'User-Agent': UA }
  });
  const pages = (r.data && r.data.query && r.data.query.pages) || {};
  return Object.values(pages)
    .map(p => p.imageinfo && p.imageinfo[0])
    .filter(i => i && /^image\/(jpeg|png|webp)/.test(i.mime || ''))
    .map(i => i.thumburl || i.url).filter(Boolean);
}

async function findImages(q) {
  const sources = [['bing', fromBing], ['pinterest', fromPinterest], ['duckduckgo', fromDuckDuckGo], ['prince', fromPrince], ['wikimedia', fromWikimedia]];
  const all = [];
  const used = [];
  for (const [name, fn] of sources) {
    try {
      const urls = await fn(q);
      if (urls && urls.length) { all.push(...urls); used.push(name); }
    } catch (e) {
      console.log(`[IMG] ${name} failed:`, e.message);
    }
    if (new Set(all).size >= 20) break; // kaafi links mil gaye
  }
  return { name: used.join('+') || null, urls: [...new Set(all)] };
}

async function download(url) {
  const r = await axios.get(url, {
    responseType: 'arraybuffer',
    timeout: 15000,
    maxContentLength: 8 * 1024 * 1024,
    headers: { 'User-Agent': UA, Referer: 'https://www.bing.com/', Accept: 'image/*,*/*' }
  });
  const type = String(r.headers['content-type'] || '');
  if (!type.startsWith('image/')) throw new Error('not an image');
  return Buffer.from(r.data);
}

module.exports = {
  name: 'img',
  aliases: ['googleimage', 'image', 'imagesearch'],
  category: 'media',
  description: '🖼️ Search for images (up to 8 results)',
  usage: '.img <search term>',

  async execute(sock, msg, args, extra) {
    const { reply, react, from } = extra;
    try {
      if (!args.length) return reply('❌ Search term likho.\n\nExample: `.img Imran Khan`');

      const query = args.join(' ');
      await react('🔍');

      const { name, urls } = await findImages(query);
      if (!urls.length) {
        await react('❌');
        return reply(`❌ *${query}* ki koi image nahi mili. Thori der baad dobara try karo.`);
      }

      let sent = 0;
      for (const url of urls) {
        if (sent >= MAX_SEND) break;
        try {
          const buf = await download(url);
          await sock.sendMessage(from, {
            image: buf,
            caption: `🖼️ *${query}* (${sent + 1}/${MAX_SEND})`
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
