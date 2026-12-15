// plugins/profile-menu.js
//  .profile / .myprofile / .menuprofile  -> requesting user ka profile card (DP + role + bot info)
//  .cmdlist / .commands / .allcmds / .listcmds -> banner + saari Ashu commands ki list + View Channel button (no carousel)
const { cmd } = require('../arslan');
const cm = require('../lib/menu');

cmd({
    pattern: 'profile',
    alias: ['myprofile', 'menuprofile'],
    use: '.profile',
    desc: 'Apna profile card (DP, role, bot info)',
    category: 'system',
    react: '👤',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    await cm.sendProfileCard(conn, mek, ctx.from || m.chat, ctx);
});

cmd({
    pattern: 'cmdlist',
    alias: ['commands', 'allcmds', 'listcmds'],
    use: '.cmdlist',
    desc: 'Saari commands ek hi list mein',
    category: 'system',
    react: '📋',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    await cm.sendMenu(conn, mek, ctx.from || m.chat, {});
});
