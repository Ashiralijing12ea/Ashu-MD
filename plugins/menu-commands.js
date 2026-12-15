// plugins/menu-commands.js — .cmenu ab carousel nahi: wahi non-carousel menu
// (banner + command list + View Channel button) jo .menu / .cmdlist bhejte hain.
const { cmd } = require('../arslan');
const menu = require('../lib/menu');

cmd({
    pattern: 'cmenu',
    alias: ['swipemenu', 'cardmenu', 'cmenu1'],
    use: '.cmenu',
    desc: 'Bot menu (banner + all commands + channel button)',
    category: 'system',
    react: '📜',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    await menu.sendMenu(conn, mek, ctx.from || m.chat, {});
});
