// Wardo — Pass It On, API (v2, 2026-07-03)
// Pure JSON API + redirects. Supabase rewrites text/html to text/plain on the
// shared domain (anti-phishing), so all pages live on GitHub Pages (FRONT) and
// this function only serves JSON, stores photos, and redirects old-style links.

import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

const BUCKET = "wardo-passon";
const TABLE = "wardo_passon_cards";
const FRONT = "https://wardocircularfashion.github.io/passon";

const LIMITS = { title: 80, story: 1200, name: 60, message: 300, photoBytes: 8 * 1024 * 1024 };
const PHOTO_TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET,POST,OPTIONS",
  "access-control-allow-headers": "content-type",
};

const ALPHA = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789";
function rand(n: number) {
  const b = crypto.getRandomValues(new Uint8Array(n));
  let s = "";
  for (const x of b) s += ALPHA[x % ALPHA.length];
  return s;
}

const clean = (v: FormDataEntryValue | null, max: number) =>
  typeof v === "string" ? v.trim().slice(0, max) : "";

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...CORS } });

const redirect = (to: string) => new Response(null, { status: 302, headers: { location: to } });

const photoUrl = (path: string) => `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${path}`;

const cardUrl = (slug: string) => `${FRONT}/card.html?c=${slug}`;
const giverUrl = (secret: string) => `${FRONT}/giver.html?g=${secret}`;

const waShare = (title: string, slug: string) =>
  `https://wa.me/?text=${encodeURIComponent(`"${title}" is looking for its next keeper. It comes with a story — read it and claim it here: ${cardUrl(slug)}`)}`;

// ---------- API ----------

async function apiCreate(req: Request) {
  const fd = await req.formData();
  if (clean(fd.get("website"), 10) !== "") return json({ error: "Rejected." }, 400); // honeypot

  const giver_name = clean(fd.get("giver_name"), LIMITS.name);
  const item_title = clean(fd.get("item_title"), LIMITS.title);
  const story = clean(fd.get("story"), LIMITS.story);
  const photo = fd.get("photo");

  if (!giver_name || !item_title || !story) return json({ error: "Please fill in the piece, its story, and your name." }, 400);
  if (!(photo instanceof File) || photo.size === 0) return json({ error: "Please add a photo of the garment." }, 400);
  if (photo.size > LIMITS.photoBytes) return json({ error: "Photo is too large — please use one under 8 MB." }, 400);
  const ext = PHOTO_TYPES[photo.type];
  if (!ext) return json({ error: "Please use a JPEG, PNG, or WebP photo." }, 400);

  const slug = rand(10);
  const giver_secret = rand(24);
  const photo_path = `${slug}/${rand(8)}.${ext}`;

  const up = await db.storage.from(BUCKET).upload(photo_path, photo, { contentType: photo.type, cacheControl: "31536000" });
  if (up.error) return json({ error: "Could not save the photo — try again." }, 500);

  const ins = await db.from(TABLE).insert({ slug, giver_secret, giver_name, item_title, story, photo_path });
  if (ins.error) return json({ error: "Could not create the card — try again." }, 500);

  return json({ card_url: cardUrl(slug), giver_url: giverUrl(giver_secret), wa_url: waShare(item_title, slug) });
}

async function apiCard(slug: string) {
  const { data } = await db
    .from(TABLE)
    .select("slug, item_title, story, giver_name, status, claimed_by_name, photo_path")
    .eq("slug", slug)
    .maybeSingle();
  if (!data) return json({ error: "Card not found." }, 404);
  const { photo_path, ...rest } = data;
  return json({ ...rest, photo_url: photoUrl(photo_path), wa_url: waShare(data.item_title, data.slug) });
}

async function apiGiver(secret: string) {
  const { data } = await db
    .from(TABLE)
    .select("slug, item_title, story, giver_name, status, claimed_by_name, claim_message, photo_path")
    .eq("giver_secret", secret)
    .maybeSingle();
  if (!data) return json({ error: "Not found." }, 404);
  const { photo_path, ...rest } = data;
  return json({ ...rest, photo_url: photoUrl(photo_path), card_url: cardUrl(data.slug), wa_url: waShare(data.item_title, data.slug) });
}

async function apiClaim(req: Request) {
  const b = await req.json().catch(() => ({}));
  const slug = typeof b.slug === "string" ? b.slug : "";
  const name = typeof b.name === "string" ? b.name.trim().slice(0, LIMITS.name) : "";
  const message = typeof b.message === "string" ? b.message.trim().slice(0, LIMITS.message) : "";
  if (!slug || !name) return json({ error: "Please tell us your name." }, 400);

  const upd = await db
    .from(TABLE)
    .update({ status: "claimed", claimed_by_name: name, claim_message: message || null, claimed_at: new Date().toISOString() })
    .eq("slug", slug)
    .eq("status", "offered")
    .select("slug");
  if (upd.error) return json({ error: "Something went wrong — try again." }, 500);
  if (!upd.data?.length) {
    const { data } = await db.from(TABLE).select("status").eq("slug", slug).maybeSingle();
    return data ? json({ error: "Someone claimed it first." }, 409) : json({ error: "Card not found." }, 404);
  }
  return json({ ok: true });
}

async function apiHandover(req: Request) {
  const b = await req.json().catch(() => ({}));
  const secret = typeof b.secret === "string" ? b.secret : "";
  if (!secret) return json({ error: "Missing link secret." }, 400);
  const upd = await db
    .from(TABLE)
    .update({ status: "handed_over" })
    .eq("giver_secret", secret)
    .eq("status", "claimed")
    .select("slug");
  if (upd.error) return json({ error: "Something went wrong." }, 500);
  if (!upd.data?.length) return json({ error: "Nothing to mark — is it claimed yet?" }, 409);
  return json({ ok: true });
}

// ---------- router ----------

Deno.serve(async (req) => {
  try {
    const url = new URL(req.url);
    const p = url.pathname;
    const i = p.indexOf("/passon");
    let path = i >= 0 ? p.slice(i + "/passon".length) : p;
    if (path === "") path = "/";

    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

    if (req.method === "POST" && path === "/api/create") return await apiCreate(req);
    if (req.method === "POST" && path === "/api/claim") return await apiClaim(req);
    if (req.method === "POST" && path === "/api/handover") return await apiHandover(req);

    const mCardApi = path.match(/^\/api\/card\/([a-zA-Z0-9]{6,20})$/);
    if (req.method === "GET" && mCardApi) return await apiCard(mCardApi[1]);
    const mGiverApi = path.match(/^\/api\/giver\/([a-zA-Z0-9]{16,40})$/);
    if (req.method === "GET" && mGiverApi) return await apiGiver(mGiverApi[1]);

    // Old-style / short links redirect to the Pages front end.
    const mCard = path.match(/^\/c\/([a-zA-Z0-9]{6,20})$/);
    if (req.method === "GET" && mCard) return redirect(cardUrl(mCard[1]));
    const mGiver = path.match(/^\/g\/([a-zA-Z0-9]{16,40})$/);
    if (req.method === "GET" && mGiver) return redirect(giverUrl(mGiver[1]));
    if (req.method === "GET" && path === "/") return redirect(`${FRONT}/`);

    return json({ error: "Not found." }, 404);
  } catch (e) {
    console.error("passon error:", e);
    return json({ error: "Internal error." }, 500);
  }
});
