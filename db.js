import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import pg from "pg";

const { Pool } = pg;

export const APP_NAME = "ArifKiranaPro";
export const SCHEMA_VERSION = 3;
export const MAX_LIMIT = 10000000;
export const MAX_EVENTS = 200;
export const UNITS = ["packet", "piece", "jar", "bottle", "box", "kg", "g", "litre", "ml"];
export const DECIMAL_UNITS = new Set(["kg", "g", "litre", "ml"]);
export const ZONES = ["ladi", "counter_jar", "fridge", "crate", "shelf"];
export const CAT_PALETTE = ["#075c45", "#7c3aed", "#b54708", "#0284c7", "#0d9488", "#4f46e5", "#475569", "#be123c"];

export const DEFAULT_CATEGORIES = [
  { name: "Namkeen", colour: "#b54708", bay: "left" },
  { name: "Biscuit", colour: "#075c45", bay: "left" },
  { name: "Chocolate", colour: "#7c3aed", bay: "left" },
  { name: "Cold Drinks", colour: "#0284c7", bay: "right" },
  { name: "Grocery", colour: "#4f46e5", bay: "right" },
  { name: "Soap", colour: "#0d9488", bay: "left" },
  { name: "Others", colour: "#475569", bay: "right" }
];

// Initial shop catalog directly modeled from Arif's 3 real shop photos
export function buildInitialSeedProducts(nowIso) {
  const mk = (name, aliases, category, unit, packQty, buyRs, sellRs, stock, zone) => ({
    id: `seed_${crypto.randomBytes(4).toString("hex")}`,
    name,
    aliases,
    category,
    unit,
    packQty,
    buyPackPaise: Math.round(buyRs * 100),
    sellPaise: Math.round(sellRs * 100),
    stock,
    lowStockLevel: 5,
    zone,
    demo: false,
    createdAt: nowIso,
    updatedAt: nowIso
  });

  return [
    mk("Takatak Chatpata Masala 5 wala", "takatak, taka tak, masala", "Namkeen", "packet", 30, 126, 5, 36, "ladi"),
    mk("Chips Salted 5 wala", "chips, yellow chips", "Namkeen", "packet", 24, 100, 5, 24, "ladi"),
    mk("Moong Dal 5 wala", "moong dal, mung dal", "Namkeen", "packet", 30, 126, 5, 30, "ladi"),
    mk("Aloo Bhujia 5 wala", "bhujia, alu bhujia", "Namkeen", "packet", 30, 126, 5, 28, "ladi"),
    mk("Navrattan Mix 5 wala", "navrattan, mixture", "Namkeen", "packet", 30, 126, 5, 18, "ladi"),
    mk("Punjabi Tadka 5 wala", "punjabi tadka, tadka", "Namkeen", "packet", 30, 126, 5, 20, "ladi"),
    mk("Fun Pop Corn 5 wala", "popcorn, pop corn", "Namkeen", "packet", 24, 98, 5, 15, "ladi"),
    mk("Salted Peanuts 5 wala", "peanuts, moongfali", "Namkeen", "packet", 24, 98, 5, 14, "ladi"),
    mk("Little Bites Cake 10 wala", "little bites, cake", "Biscuit", "packet", 12, 102, 10, 12, "ladi"),
    mk("Orion ChocoPie", "chocopie, choco pie, orion", "Chocolate", "box", 12, 115, 10, 10, "counter_jar"),
    mk("Prince Bubble Stick", "bubble stick, prince", "Chocolate", "box", 20, 80, 5, 16, "counter_jar"),
    mk("Truffle Jar", "truffle, truffles, jar", "Chocolate", "piece", 40, 160, 5, 35, "counter_jar"),
    mk("Mango Candy Jar", "candy, toffee, jar", "Chocolate", "piece", 50, 40, 1, 45, "counter_jar"),
    mk("Coca-Cola 250ml", "coke, coca cola, thanda", "Cold Drinks", "bottle", 24, 420, 20, 24, "fridge"),
    mk("Sprite 250ml", "sprite, cold drink", "Cold Drinks", "bottle", 24, 420, 20, 4, "fridge"),
    mk("Amul Milk Crate", "amul, doodh, milk", "Grocery", "packet", 12, 312, 28, 12, "crate"),
    mk("Surya Biscuits Box", "surya, biscuit", "Biscuit", "packet", 20, 160, 10, 18, "shelf")
  ];
}

export function hashPin(pin, salt) {
  return crypto.scryptSync(String(pin), salt, 32).toString("hex");
}

export function createEmptyState(pin = "1234") {
  const now = new Date().toISOString();
  const salt = crypto.randomBytes(16).toString("hex");
  return {
    app: APP_NAME,
    version: SCHEMA_VERSION,
    initialized: true,
    shopConfig: {
      shopName: "Arif Kirana Store",
      ownerName: "Arif Bhai",
      pinSalt: salt,
      pinHash: hashPin(pin, salt),
      authSecret: crypto.randomBytes(32).toString("hex"),
      mapUrl: "https://maps.app.goo.gl/tmrYbC34AxrSyuw8A",
      mapLat: 26.8467,
      mapLng: 80.9462,
      mapAddress: "Arif Kirana Store (Pin Settings/Map se update karein)"
    },
    categories: structuredClone(DEFAULT_CATEGORIES),
    products: buildInitialSeedProducts(now),
    trash: [],
    bills: [],
    khataCustomers: [],
    khataEntries: [],
    events: [
      {
        id: `ev_${Date.now().toString(36)}`,
        message: "Arif Kirana Pro v3 shop catalog initialized (real shop photos ke hisaab se)",
        type: "init",
        undo: null,
        at: now
      }
    ],
    meta: {
      createdAt: now,
      lastBackupAt: null,
      lastChangeAt: now
    }
  };
}

export function normalizeText(input) {
  const hiMap = {
    "टकाटक": "taka tak", "पार्ले जी": "parle g", "विक्स": "vicks", "मैगी": "maggi",
    "पेटी": "peti", "पैकेट": "packet", "स्टॉक": "stock", "रेट": "rate",
    "मार्जिन": "margin", "उधार": "udhaar", "बिल": "bill", "खाता": "khata",
    "कोका कोला": "coca cola", "अमूल": "amul", "नमकीन": "namkeen"
  };
  const digits = { "०": "0", "१": "1", "२": "2", "३": "3", "४": "4", "५": "5", "६": "6", "७": "7", "८": "8", "९": "9" };
  let s = String(input || "").trim();
  for (const [hi, en] of Object.entries(hiMap)) s = s.split(hi).join(` ${en} `);
  s = s.replace(/[०-९]/g, (d) => digits[d] || d).toLowerCase();
  return s.replace(/[^\w\s.]/g, " ").replace(/\s+/g, " ").trim();
}

export function calcMetrics(p) {
  const unitInPaise = p.buyPackPaise / p.packQty;
  const marginPaise = p.sellPaise - unitInPaise;
  return {
    unitInPaise,
    marginPaise,
    isLoss: marginPaise < 0,
    isLow: p.stock <= p.lowStockLevel
  };
}

export function validateProduct(p, categories) {
  const errs = [];
  const name = String(p.name || "").trim();
  if (!name || name.length > 100) errs.push("Product ka naam khali nahi ho sakta (max 100 letters).");
  if (!categories.some((c) => c.name === p.category)) errs.push("Category maujood honi chahiye.");
  if (!UNITS.includes(p.unit)) errs.push("Unit sahi nahi hai.");
  if (!(Number(p.packQty) > 0) || Number(p.packQty) > MAX_LIMIT) errs.push("Pack quantity 0 se zyada honi chahiye.");
  if (!Number.isInteger(p.buyPackPaise) || p.buyPackPaise < 0 || p.buyPackPaise > MAX_LIMIT * 100) errs.push("IN price galat hai.");
  if (!Number.isInteger(p.sellPaise) || p.sellPaise < 0 || p.sellPaise > MAX_LIMIT * 100) errs.push("OUT price galat hai.");
  if (typeof p.stock !== "number" || Number.isNaN(p.stock) || p.stock < 0 || p.stock > MAX_LIMIT) {
    errs.push("Stock 0 ya usse zyada hona chahiye.");
  } else if (!DECIMAL_UNITS.has(p.unit) && !Number.isInteger(p.stock)) {
    errs.push(`${p.unit} mein poora number hona chahiye.`);
  }
  return errs;
}

export function fuzzySearchProducts(query, products) {
  const qNorm = normalizeText(query);
  if (!qNorm) return [];
  const qCompact = qNorm.replace(/\s+/g, "");
  const qWords = qNorm.split(" ").filter(Boolean);
  const scored = [];
  for (const p of products) {
    const cands = [p.name, ...(p.aliases ? p.aliases.split(",") : [])].map(normalizeText).filter(Boolean);
    let score = 0;
    for (const c of cands) {
      const cc = c.replace(/\s+/g, "");
      if (c === qNorm || cc === qCompact) score = Math.max(score, 100);
      else if (c.includes(qNorm) || cc.includes(qCompact)) score = Math.max(score, 80);
      else if (qNorm.includes(c) || qCompact.includes(cc)) score = Math.max(score, 70);
      else {
        const cw = c.split(" ").filter(Boolean);
        const hits = qWords.filter((w) => cw.some((x) => x.includes(w) || w.includes(x)));
        if (hits.length) score = Math.max(score, Math.round((hits.length / Math.max(qWords.length, cw.length)) * 60));
      }
    }
    if (score >= 35) scored.push({ p, score });
  }
  scored.sort((a, b) => b.score - a.score || a.p.name.localeCompare(b.p.name));
  return scored.map((s) => s.p);
}

/**
 * Store engine: Postgres JSONB + relational tables when DATABASE_URL is present,
 * automatic local file storage fallback when running locally without Postgres.
 */
export class ShopDatabase {
  constructor() {
    this.pool = null;
    this.mode = "file";
    this.filePath = path.join(process.cwd(), "data", "local-db.json");
    this.state = null;
  }

  async init() {
    if (process.env.DATABASE_URL) {
      const useSsl = !process.env.DATABASE_URL.includes("localhost") && !process.env.DATABASE_URL.includes("127.0.0.1");
      this.pool = new Pool({
        connectionString: process.env.DATABASE_URL,
        ssl: useSsl ? { rejectUnauthorized: false } : false
      });
      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS arif_store_snapshot (
          id INTEGER PRIMARY KEY,
          payload JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE TABLE IF NOT EXISTS arif_products (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          category TEXT NOT NULL,
          unit TEXT NOT NULL,
          pack_qty DOUBLE PRECISION NOT NULL,
          buy_pack_paise INTEGER NOT NULL,
          sell_paise INTEGER NOT NULL,
          stock DOUBLE PRECISION NOT NULL,
          zone TEXT NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE TABLE IF NOT EXISTS arif_bills (
          id TEXT PRIMARY KEY,
          bill_no TEXT NOT NULL,
          customer_name TEXT,
          payment_mode TEXT NOT NULL,
          total_paise INTEGER NOT NULL,
          items JSONB NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE TABLE IF NOT EXISTS arif_khata_entries (
          id TEXT PRIMARY KEY,
          customer_id TEXT NOT NULL,
          customer_name TEXT NOT NULL,
          entry_type TEXT NOT NULL,
          amount_paise INTEGER NOT NULL,
          note TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
      this.mode = "postgres";
      const res = await this.pool.query("SELECT payload FROM arif_store_snapshot WHERE id = 1");
      if (res.rows.length > 0) {
        this.state = res.rows[0].payload;
      } else {
        this.state = createEmptyState();
        await this.persist(this.state);
      }
    } else {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      if (fs.existsSync(this.filePath)) {
        this.state = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
      } else {
        this.state = createEmptyState();
        await this.persist(this.state);
      }
    }
  }

  getState() {
    return this.state;
  }

  getPublicState() {
    const { shopConfig, ...rest } = this.state;
    return {
      ...rest,
      dbMode: this.mode,
      shopConfig: {
        shopName: shopConfig.shopName,
        ownerName: shopConfig.ownerName,
        mapUrl: shopConfig.mapUrl,
        mapLat: shopConfig.mapLat,
        mapLng: shopConfig.mapLng,
        mapAddress: shopConfig.mapAddress
      }
    };
  }

  async persist(nextState) {
    this.state = nextState;
    if (this.mode === "postgres" && this.pool) {
      const client = await this.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(
          `INSERT INTO arif_store_snapshot (id, payload, updated_at)
           VALUES (1, $1::jsonb, NOW())
           ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()`,
          [JSON.stringify(nextState)]
        );
        // Sync relational mirror tables for SQL inspection / BI reporting
        await client.query("DELETE FROM arif_products");
        for (const p of nextState.products) {
          await client.query(
            `INSERT INTO arif_products (id, name, category, unit, pack_qty, buy_pack_paise, sell_paise, stock, zone, updated_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
            [p.id, p.name, p.category, p.unit, p.packQty, p.buyPackPaise, p.sellPaise, p.stock, p.zone || "shelf", p.updatedAt || new Date().toISOString()]
          );
        }
        await client.query("COMMIT");
      } catch (e) {
        await client.query("ROLLBACK");
        throw e;
      } finally {
        client.release();
      }
    } else {
      fs.writeFileSync(this.filePath, JSON.stringify(nextState, null, 2), "utf8");
    }
  }

  async mutate(fn) {
    const draft = structuredClone(this.state);
    const result = await fn(draft);
    if (result && result.error) return result;
    draft.meta.lastChangeAt = new Date().toISOString();
    await this.persist(draft);
    return { ok: true, result };
  }
}

export function pushEvent(draft, message, type, undo = null) {
  draft.events.unshift({
    id: `ev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    message,
    type,
    undo,
    at: new Date().toISOString()
  });
  if (draft.events.length > MAX_EVENTS) {
    draft.events = draft.events.slice(0, MAX_EVENTS);
  }
}
