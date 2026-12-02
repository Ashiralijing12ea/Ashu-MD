/**
 * .img <search> — Image search with automatic fallbacks
 * 1) Pinterest search (lib/dl-v9)   2) Bing Images   3) PrinceTech API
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
    params: { q, form: 'HDRSC2', first: 1 },
    timeout: 20000,
    headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' },
    responseType: 'text'
  });
  const html = String(r.data || '').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  const out = [];
  const re = /"murl":"(https?:[^"]+?\.(?:jpe?g|png|webp))"/gi;
  let m;
  while ((m = re.exec(html)) && out.length < 30) out.push(m[1].replace(/\\\//g, '/'));
  return out;
}

async function fromPrince(q) {
  const r = await axios.get('https://api.princetechn.com/api/search/googleimage', {
    params: { apikey: 'prince', query: q },
    timeout: 15000,
    headers: { 'User-Agent': UA }
  });
  const d = r.data;
  return d && d.success && Array.isArray(d.results) ? d.results : [];
}

async function findImages(q) {
  const sources = [['pinterest', fromPinterest], ['bing', fromBing], ['prince', fromPrince]];
  for (const [name, fn] of sources) {
    try {
      const urls = [...new Set(await fn(q))];
      if (urls.length) return { name, urls };
    } catch (e) {
      console.log(`[IMG] ${name} failed:`, e.message);
    }
  }
  return { name: null, urls: [] };
}

async function download(url) {
  const r = await axios.get(url, {
    responseType: 'arraybuffer',
    timeout: 15000,
    maxContentLength: 8 * 1024 * 1024,
    headers: { 'User-Agent': UA, Referer: 'https://www.bing.com/' }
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
