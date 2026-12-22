# Arif Kirana Pro (v3)

Commercial, AI-powered, full-stack shop management PWA built for **Arif Kirana Store** (Owner: Arif Bhai), modeled directly from Arif's real two-bay kirana shop photos.

## Features
- **PostgreSQL Cloud Database (`db.js`):** Persistent relational + snapshot storage on Railway (`DATABASE_URL`), with automatic local file fallback for local testing.
- **Human-like Hindi/Hinglish AI Agent (`ai-agent.js`):** Powered by **Gemini API (`gemini-4-hydrogen` + `gemini-3.8-flash-tts`)** with function calling for rate lookup, stock updates, Kaccha Bill creation, Khata/Udhaar logging, and 3D shop control — plus a built-in smart fallback if `GEMINI_API_KEY` is not yet set. Every financial/stock change goes through an explicit **Preview → Confirm** step.
- **Three.js WebGL 3D Digital Twin (`public/shop3d.js`):** Interactive 3D replica of Arif's two-bay shop (granite front steps, left wooden counter with candy jars, hanging *ladi* snack strips, spinning ceiling fan, right bay with red Coca-Cola glass-door fridge and Amul crates) with click-to-inspect rate cards and camera vantage flights.
- **Quick Billing (`Kaccha Bill`) & `Khata (Udhaar)`:** Itemized bills with stock deduction, Cash/UPI/Udhaar payment modes, and customer Udhaar/Jama ledger with WhatsApp reminder links.
- **Owner PIN Security:** Protected by owner PIN login (default demo PIN `1234`, changeable in Settings).
- **Shop Map Tab:** Embedded OpenStreetMap + Google Maps link + 1-tap GPS pin updater.
- **Installable Android PWA:** `manifest.webmanifest`, `sw.js`, `icon.svg`.

## Environment Variables (Railway)
- `DATABASE_URL` — Automatically wired from Railway PostgreSQL (`${{Postgres.DATABASE_URL}}`).
- `GEMINI_API_KEY` — Your Google Gemini API key for Gemini 4 AI + natural Hindi TTS.
- `APP_SECRET` — Secret used for signing owner session tokens.
