# Ashu-MD update notes

## Kya badla
- **Pairing (view-once):** nayi pairing pure Android registration se hoti hai
  (pair code only, QR nahi) taake view-once (`.vv`) khule. Baileys rc14
  pairing patches (nonce / platform id / display / UA device) postinstall,
  Docker build aur har start par lagte hain.
- **Purani sessions:** jo number pehle Ubuntu se pair ho chuka hai wo apni
  purani presentation par chalta rahega (identity switch se session gir sakta
  hai). Us number par view-once chahiye to **ek baar dobara pair** karo —
  nayi pairing Android hogi aur `.vv` chalega.
- **Menu:** `.menu` / `.cmdlist` / `.cmenu` — carousel khatam. Banner image +
  VIP header, phir saari Ashu commands ki list, neeche 📢 VIEW CHANNEL button
  (Ashu channel). `.menu` par menu voice pehle ki tarah aati hai.
- **Media:** `.song` / `.video` / `.img` aur baqi download commands naya
  media engine use karte hain (Node 22 + yt-dlp[default]). YouTube cookies
  chahiye hon to Railway mein `YTDLP_COOKIES_B64` set karo.
- **Secrets:** koi key/number code mein nahi — sab env se (neeche dekho).
  Auto-follow default **OFF** hai.

## Railway Variables (set karna zaroori hai)
`.env.example` dekho. Khaas taur par:
- `MONGODB_URI` — na ho to bot local mode mein chalega (sessions restart par ja sakti hain)
- `OWNER_NUMBER` — owner ka number (paired account hamesha owner hai)
- `ASHU_PANEL_TOKEN` — panel password (na ho to panel band rahega)
- Optional: `PRINCE_API_KEY`, `IMGBB_API_KEY`, `TELEGRAM_BOT_TOKEN`,
  `YTDLP_COOKIES_B64`, `AUTO_FOLLOW_CHANNEL=true` (sirf chahiye to)

## Live test
1. Fresh number pair karo (pair code) → Connected aaye → view-once bhej kar `.vv` test karo.
2. `.menu`, `.cmdlist`, `.cmenu` → banner + list + View Channel button, carousel nahi.
3. `.song <naam>`, `.video <naam>`, `.img <naam>` → media aaye.
