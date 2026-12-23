// NCM order app: Cloudflare Worker that serves the phone app (public/) and its API.
// Secrets (wrangler secret put ... / .dev.vars locally): NCM_API_TOKEN, GEMINI_API_KEY, APP_PIN, PICKUP_PHONE, PICKUP_ADDRESS
// Settings in wrangler.toml [vars].
import { matchBranch } from "./branches.js";

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// ---------- NCM ----------
function ncmBase(env) {
  return (env.NCM_ENV || "demo").toLowerCase() === "production"
    ? "https://portal.nepalcanmove.com"
    : "https://demo.nepalcanmove.com";
}

async function ncm(env, method, path, { query, body } = {}) {
  const url = new URL(path, ncmBase(env));
  for (const [k, v] of Object.entries(query || {})) url.searchParams.set(k, String(v));
  const headers = { Accept: "application/json" };
  if (env.NCM_API_TOKEN) headers.Authorization = `Token ${env.NCM_API_TOKEN}`;
  if (body) headers["Content-Type"] = "application/json";
  const res = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  if (!res.ok) {
    const msg = typeof data === "object" && data ? data.message || data.Message || JSON.stringify(data) : String(data);
    throw new Error(`NCM: ${String(msg).slice(0, 300)}`);
  }
  return data;
}

let branchCache = { at: 0, list: null };
async function getBranches(env) {
  if (branchCache.list && Date.now() - branchCache.at < 6 * 3600 * 1000) return branchCache.list;
  const list = await ncm(env, "GET", "/api/v2/branches");
  branchCache = { at: Date.now(), list };
  return list;
}

const chargeCache = new Map();
async function deliveryCharge(env, destination) {
  const key = `${env.PICKUP_BRANCH}>${destination}`;
  if (chargeCache.has(key)) return chargeCache.get(key);
  const data = await ncm(env, "GET", "/api/v1/shipping-rate", {
    query: { creation: env.PICKUP_BRANCH, destination, type: "Pickup/Collect" },
  });
  const charge = Number(data.charge);
  if (!Number.isFinite(charge)) throw new Error(`NCM gave no delivery charge for ${destination}`);
  chargeCache.set(key, charge);
  return charge;
}

// ---------- Gemini ----------
const ORDER_SCHEMA = {
  type: "OBJECT",
  properties: {
    orders: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          serial: { type: "STRING", description: "Order number written on the sheet, e.g. '2', or empty" },
          name: { type: "STRING" },
          phone: { type: "STRING", description: "Digits only" },
          phone2: { type: "STRING", description: "Second phone, digits only, or empty" },
          address: { type: "STRING", description: "Delivery address in English letters" },
          places: {
            type: "ARRAY",
            items: { type: "STRING" },
            description: "Place names from the address in English letters, most specific first, e.g. ['Chindada','Pokhara']",
          },
          package: { type: "STRING", description: "Short item list, e.g. 'D cup bra x2 (36), cotton panty x3'" },
          items_total: { type: "NUMBER", description: "Total price of the items only, without any delivery charge" },
          doubts: {
            type: "ARRAY",
            items: { type: "STRING" },
            description: "Anything unclear: crossed-out or unreadable digits, unsure spellings, totals that do not add up",
          },
        },
        required: ["name", "phone", "address", "places", "package", "items_total", "doubts"],
      },
    },
  },
  required: ["orders"],
};

const PROMPT = `This photo shows one or more handwritten delivery orders from a small shop in Nepal.
Each order usually has: a number, the customer's name, phone number in brackets, the address, then lines of
"item  price x qty = amount" and a total. A line like "d x 170" or "dx" refers to the delivery charge.

Return every order you can see. Rules:
- items_total is the sum of the items only. Never include a delivery amount ("d x 170" etc.) in it.
  Check the arithmetic; if the written total differs from your sum, use the written item total and add a doubt.
- Phone numbers in Nepal have 10 digits and start with 9. If a digit is crossed out, unclear,
  or the count is not 10, give your best reading and add a doubt.
- Write the address and places in English letters even if written in Nepali (Devanagari).
  If you cannot read the address, give your best guess and add a doubt.
- Put sizes in brackets in package, e.g. "D cup bra x2 (36)".
- Do not invent orders that are cut off or missing; mention a partly visible order in that order's doubts.`;

async function readPhoto(env, mimeType, base64) {
  const model = env.GEMINI_MODEL || "gemini-3.5-flash-lite";
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
    body: JSON.stringify({
      contents: [{ parts: [{ inline_data: { mime_type: mimeType, data: base64 } }, { text: PROMPT }] }],
      generationConfig: { responseMimeType: "application/json", responseSchema: ORDER_SCHEMA, temperature: 0 },
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || `HTTP ${res.status}`;
    if (res.status === 429) throw new HttpError(429, "Gemini's free limit was reached. Wait a minute and try again.");
    throw new Error(`Gemini: ${msg}`);
  }
  const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
  try {
    return JSON.parse(text).orders || [];
  } catch {
    throw new Error("Gemini did not return readable orders. Try a clearer photo.");
  }
}

// ---------- API handlers ----------
function checkPin(req, env) {
  const given = req.headers.get("x-app-pin") || "";
  const want = String(env.APP_PIN || "");
  if (!want) throw new HttpError(500, "APP_PIN is not set on the server");
  let diff = given.length ^ want.length;
  for (let i = 0; i < want.length; i++) diff |= (given.charCodeAt(i) || 0) ^ want.charCodeAt(i);
  if (diff) throw new HttpError(401, "Wrong PIN");
}

function phoneDoubt(phone, label) {
  return /^9\d{9}$/.test(phone || "") ? null : `${label} "${phone || ""}" is not 10 digits starting with 9`;
}

async function handleRead(req, env) {
  const { image, mimeType } = await req.json();
  if (!image) throw new HttpError(400, "No photo received");
  const [raw, branches] = await Promise.all([readPhoto(env, mimeType || "image/jpeg", image), getBranches(env)]);

  const orders = [];
  for (const o of raw) {
    const phone = String(o.phone || "").replace(/\D/g, "");
    const phone2 = String(o.phone2 || "").replace(/\D/g, "");
    const doubts = [...(o.doubts || [])];
    const pd = phoneDoubt(phone, "Phone");
    if (pd) doubts.push(pd);

    const match = matchBranch(branches, [...(o.places || []), o.address || ""]);
    let delivery = null;
    if (match.branch) {
      try {
        delivery = await deliveryCharge(env, match.branch);
      } catch (e) {
        doubts.push(String(e.message));
      }
    } else {
      doubts.push("No NCM branch found for this address. Choose one.");
    }
    if (match.alternatives.length) doubts.push(`Other possible branches: ${match.alternatives.join(", ")}`);

    orders.push({
      serial: o.serial || "",
      name: o.name || "",
      phone,
      phone2,
      address: o.address || "",
      branch: match.branch || "",
      suggestions: match.branch ? [match.branch, ...match.alternatives] : [],
      package: o.package || "",
      items_total: Number(o.items_total) || 0,
      delivery,
      doubts,
    });
  }
  return json({ orders });
}

async function handleBranches(env) {
  const branches = await getBranches(env);
  return json({
    branches: branches
      .map((b) => ({
        name: b.name,
        areas: String(b.areas_covered || "")
          .split(",")
          .map((a) => a.trim())
          .filter(Boolean),
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  });
}

async function handleCharge(req, env) {
  const { branch } = await req.json();
  const names = new Set((await getBranches(env)).map((b) => b.name));
  if (!names.has(branch)) throw new HttpError(400, `"${branch}" is not an NCM branch`);
  return json({ branch, delivery: await deliveryCharge(env, branch) });
}

async function handleMatch(req, env) {
  const { address } = await req.json();
  const parts = String(address || "")
    .split(/[,\n]/)
    .map((s) => s.replace(/[-\d]+/g, " ").trim())
    .filter(Boolean);
  return json(matchBranch(await getBranches(env), [...parts, String(address || "")]));
}

async function handleCreate(req, env) {
  const { orders } = await req.json();
  if (!Array.isArray(orders) || !orders.length) throw new HttpError(400, "No orders to create");
  const names = new Set((await getBranches(env)).map((b) => b.name));

  const results = [];
  for (const o of orders) {
    const r = {
      key: o.key,
      name: o.name,
      branch: o.branch,
      phone: o.phone,
      address: o.address,
      package: o.package || "",
      items_total: Number(o.items_total),
    };
    try {
      if (!o.name || !o.phone || !o.address) throw new Error("Name, phone and address are needed");
      if (!names.has(o.branch)) throw new Error(`"${o.branch}" is not an NCM branch`);
      // Always charge the customer the delivery: COD = items + NCM's delivery charge.
      const delivery = await deliveryCharge(env, o.branch);
      const cod = Number(o.items_total) + delivery;
      if (!Number.isFinite(cod) || cod < 0) throw new Error("Item total is not a number");
      const created = await ncm(env, "POST", "/api/v1/order/create", {
        body: {
          name: o.name,
          phone: o.phone,
          phone2: o.phone2 || "",
          cod_charge: cod.toFixed(2),
          address: o.address,
          fbranch: env.PICKUP_BRANCH,
          branch: o.branch,
          package: o.package || "",
          vref_id: "",
          instruction: "",
          delivery_type: "Door2Door",
          weight: "1",
        },
      });
      Object.assign(r, { ok: true, orderid: created.orderid, delivery: created.delivery_charge ?? delivery, cod });
    } catch (e) {
      Object.assign(r, { ok: false, error: String(e.message || e) });
    }
    results.push(r);
  }

  const created = results.filter((r) => r.ok).length;
  let ticket = null;
  if (created >= Number(env.PICKUP_TICKET_MIN || 5)) {
    try {
      if (!env.PICKUP_PHONE || !env.PICKUP_ADDRESS) {
        throw new Error("PICKUP_PHONE / PICKUP_ADDRESS not set (npx wrangler secret put ...). Create the pickup ticket by hand.");
      }
      const t = await ncm(env, "POST", "/api/v2/vendor/ticket/create/new", {
        body: {
          ticket_type: "Pickup",
          branch: env.TICKET_BRANCH,
          message: `${env.PICKUP_PHONE}, No. of Packets: ${created}, Address: ${env.PICKUP_ADDRESS}`,
        },
      });
      ticket = { ok: true, id: t.ticket, packets: created };
    } catch (e) {
      ticket = { ok: false, error: String(e.message || e), packets: created };
    }
  }
  return json({ results, ticket });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
    try {
      checkPin(req, env);
      const route = `${req.method} ${url.pathname}`;
      if (route === "POST /api/login") return json({ ok: true });
      if (route === "GET /api/branches") return await handleBranches(env);
      if (route === "POST /api/read") return await handleRead(req, env);
      if (route === "POST /api/charge") return await handleCharge(req, env);
      if (route === "POST /api/match") return await handleMatch(req, env);
      if (route === "POST /api/create") return await handleCreate(req, env);
      return json({ error: "Not found" }, 404);
    } catch (e) {
      return json({ error: String(e.message || e) }, e.status || 500);
    }
  },
};
