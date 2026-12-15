// plugins/allmenu.js — .menu (NO carousel)
// Ashu banner + VIP header caption, phir Ahmad-style command list (Ashu
// registry se), neeche 📢 VIEW CHANNEL button, aur menu voice.
const { cmd } = require('../arslan');
const config = require('../config');
const menu = require('../lib/menu');

// Channel JID config.CHANNEL_LINK se khud nikalta hai (forwarded-newsletter header ke liye)
let resolvedChannel = null;
let channelFailedAt = 0;
async function getChannelInfo(conn, botName) {
    if (resolvedChannel) return resolvedChannel;
    if (channelFailedAt && Date.now() - channelFailedAt < 10 * 60 * 1000) return { jid: null, name: botName };
    try {
        const link = config.CHANNEL_LINK || config.FORCE_CHANNEL_1;
        const code = new URL(String(link)).pathname.split('/').filter(Boolean)[1];
        if (code && typeof conn.newsletterMetadata === 'function') {
            const meta = await Promise.race([
                conn.newsletterMetadata('invite', code),
                new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 3000))
            ]);
            const jid = meta && (meta.id || meta.jid);
            if (jid && String(jid).endsWith('@newsletter')) {
                resolvedChannel = { jid, name: (meta.name || botName) };
                return resolvedChannel;
            }
        }
    } catch (_) { /* header ke baghair bhi menu chalega */ }
    channelFailedAt = Date.now();
    return { jid: null, name: botName };
}

cmd({
    pattern: 'menu',
    alias: ['m', 'help', 'allmenu', 'fullmenu', 'commandlist'],
    use: '.menu  |  .menu <category>',
    desc: "Show bot categories, or one category's commands",
    category: 'system',
    react: '⚡',
    filename: __filename,
}, async (conn, mek, m, ctx) => {
    const from = ctx.from || m.chat;
    try {
        try { Promise.resolve(conn.sendPresenceUpdate('composing', from)).catch(() => {}); } catch (_) {}
        const BOT_NAME = String(config.BOT_NAME || '᯽𝐀𝐒𝐇𝐔-𝐌𝐃᯽').trim();
        const channel = await getChannelInfo(conn, BOT_NAME);
        const newsletterContext = {
            mentionedJid: [m.sender].filter(Boolean),
            ...(channel.jid ? {
                forwardingScore: 999,
                isForwarded: true,
                forwardedNewsletterMessageInfo: {
                    newsletterJid: channel.jid,
                    newsletterName: channel.name,
                    serverMessageId: 143
                }
            } : {})
        };
        await menu.sendMenu(conn, mek, from, { voice: true, contextInfo: newsletterContext });
    } catch (e) {
        console.error('AllMenu Error:', e);
        try { await ctx.reply('❌ Menu error: ' + e.message); } catch (_) {}
    }
});
