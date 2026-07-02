# Wardo — Pass It On (MVP v0)

The smallest possible circular-fashion loop: make a **pass-on card** for a garment
(photo + its story), share it on WhatsApp, and whoever loves it first claims it.
The handoff happens where it always did — in the family chat. The card keeps the
story, and the dignity, attached to the garment.

Built 2026-07-03 in one night, under Wardo Circular Fashion.

## Architecture

- **Pages** (`docs/`, GitHub Pages): `index.html` create flow → `card.html` public
  claim page → `giver.html` private status page. Static HTML + vanilla JS, Wardo
  design system (white stage, ink chrome, serif display, purple wordmark only).
- **API** (`supabase/functions/passon/`): one Supabase Edge Function (project
  `trfxjsaasyooaltvhbuo`, verify_jwt off) — create/claim/handover + card/giver JSON.
  Photos in the public `wardo-passon` storage bucket; rows in `wardo_passon_cards`
  (RLS on, zero policies — reachable only through the function).
- Why split: Supabase serves `text/html` as `text/plain` on its shared domain
  (anti-phishing), so HTML lives on Pages and the function stays JSON-only.
  `/c/:slug` and `/g/:secret` on the function 302-redirect to the Pages URLs.

## Known v0 limits (upgrade path)

- WhatsApp link previews show the generic brand image, not the garment photo —
  per-card OG tags need a server-rendered host (Cloudflare Worker + custom domain
  like `passon.wardo.in` is the planned upgrade).
- No rate limiting beyond a honeypot + size caps on create.
- No accounts; the giver's private link is the only key to their pass-on.
