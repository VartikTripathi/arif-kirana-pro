import express from "express";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ShopDatabase,
  calcMetrics,
  createEmptyState,
  hashPin,
  pushEvent,
  validateProduct,
  MAX_LIMIT
} from "./db.js";
import { generateGeminiSpeech, runAiAgent } from "./ai-agent.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const db = new ShopDatabase();

app.use(express.json({ limit: "6mb" }));

function signToken(secret) {
  const payload = Buffer.from(JSON.stringify({ role: "owner", iat: Date.now() })).toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

function verifyToken(token, secret) {
  if (!token || !token.includes(".")) return false;
  const [payload, sig] = token.split(".");
  const expected = crypto.createHmac("sha256", secret).update(payload).digest("base64url");
  try {
    return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
  } catch {
    return false;
  }
}

function requireAuth(req, res, next) {
  const auth = req.headers.authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  const secret = process.env.APP_SECRET || db.getState().shopConfig.authSecret;
  if (!verifyToken(token, secret)) {
    return res.status(401).json({ error: "Owner PIN unlock zaroori hai." });
  }
  next();
}

// Health check for Railway
app.get("/api/health", (req, res) => {
  res.json({
    ok: true,
    app: "ArifKiranaPro",
    version: 3,
    dbMode: db.mode,
    aiConfigured: Boolean(process.env.GEMINI_API_KEY)
  });
});

// Auth endpoints
app.get("/api/auth/status", (req, res) => {
  const auth = req.headers.authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  const secret = process.env.APP_SECRET || db.getState().shopConfig.authSecret;
  res.json({
    authenticated: verifyToken(token, secret),
    shopName: db.getState().shopConfig.shopName,
    ownerName: db.getState().shopConfig.ownerName,
    aiConfigured: Boolean(process.env.GEMINI_API_KEY),
    dbMode: db.mode
  });
});

app.post("/api/auth/login", (req, res) => {
  const { pin } = req.body || {};
  const cfg = db.getState().shopConfig;
  if (!pin || hashPin(pin, cfg.pinSalt) !== cfg.pinHash) {
    return res.status(401).json({ error: "Galat PIN. Default demo PIN 1234 hai." });
  }
  const secret = process.env.APP_SECRET || cfg.authSecret;
  res.json({ token: signToken(secret) });
});

app.post("/api/auth/change-pin", requireAuth, async (req, res) => {
  const { newPin } = req.body || {};
  if (!/^\d{4,8}$/.test(String(newPin || ""))) {
    return res.status(400).json({ error: "PIN 4 se 8 digits ka hona chahiye." });
  }
  await db.mutate((draft) => {
    const salt = crypto.randomBytes(16).toString("hex");
    draft.shopConfig.pinSalt = salt;
    draft.shopConfig.pinHash = hashPin(newPin, salt);
    pushEvent(draft, "Owner PIN badla gaya", "security");
  });
  res.json({ ok: true });
});

// State read
app.get("/api/state", requireAuth, (req, res) => {
  res.json(db.getPublicState());
});

// Shop config & map location update
app.post("/api/shop-config", requireAuth, async (req, res) => {
  const { shopName, ownerName, mapUrl, mapLat, mapLng, mapAddress } = req.body || {};
  await db.mutate((draft) => {
    if (shopName) draft.shopConfig.shopName = String(shopName).slice(0, 80);
    if (ownerName) draft.shopConfig.ownerName = String(ownerName).slice(0, 60);
    if (mapUrl !== undefined) draft.shopConfig.mapUrl = String(mapUrl).slice(0, 300);
    if (typeof mapLat === "number") draft.shopConfig.mapLat = mapLat;
    if (typeof mapLng === "number") draft.shopConfig.mapLng = mapLng;
    if (mapAddress !== undefined) draft.shopConfig.mapAddress = String(mapAddress).slice(0, 200);
    pushEvent(draft, "Shop config / map location update hua", "config");
  });
  res.json(db.getPublicState());
});

// Products CRUD
app.post("/api/products", requireAuth, async (req, res) => {
  const p = req.body || {};
  const out = await db.mutate((draft) => {
    const prod = {
      id: p.id || `p_${crypto.randomBytes(4).toString("hex")}`,
      name: String(p.name || "").trim().slice(0, 100),
      aliases: String(p.aliases || "").trim().slice(0, 200),
      category: String(p.category || "Others"),
      unit: String(p.unit || "packet"),
      packQty: Number(p.packQty || 1),
      buyPackPaise: Math.round(Number(p.buyPackPaise || 0)),
      sellPaise: Math.round(Number(p.sellPaise || 0)),
      stock: Number(p.stock || 0),
      lowStockLevel: Number(p.lowStockLevel ?? 5),
      zone: String(p.zone || "shelf"),
      demo: Boolean(p.demo),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    const errs = validateProduct(prod, draft.categories);
    if (errs.length) return { error: errs[0] };
    const idx = draft.products.findIndex((x) => x.id === prod.id);
    if (idx >= 0) {
      const before = structuredClone(draft.products[idx]);
      prod.createdAt = before.createdAt;
      draft.products[idx] = prod;
      pushEvent(draft, `Product edit hua: ${prod.name}`, "edit", { productId: prod.id, before });
    } else {
      draft.products.push(prod);
      pushEvent(draft, `Naya product add hua: ${prod.name}`, "add", { productId: prod.id, before: null });
    }
    return prod;
  });
  if (out.error) return res.status(400).json({ error: out.error });
  res.json({ state: db.getPublicState(), product: out.result });
});

app.post("/api/products/:id/trash", requireAuth, async (req, res) => {
  const out = await db.mutate((draft) => {
    const idx = draft.products.findIndex((x) => x.id === req.params.id);
    if (idx < 0) return { error: "Product nahi mila." };
    const [removed] = draft.products.splice(idx, 1);
    draft.trash.unshift({ ...removed, deletedAt: new Date().toISOString() });
    pushEvent(draft, `Trash mein gaya: ${removed.name}`, "delete", { productId: removed.id, before: removed });
    return removed;
  });
  if (out.error) return res.status(404).json({ error: out.error });
  res.json(db.getPublicState());
});

app.post("/api/trash/:id/restore", requireAuth, async (req, res) => {
  const out = await db.mutate((draft) => {
    const idx = draft.trash.findIndex((x) => x.id === req.params.id);
    if (idx < 0) return { error: "Trash item nahi mila." };
    const [item] = draft.trash.splice(idx, 1);
    delete item.deletedAt;
    draft.products.push(item);
    pushEvent(draft, `Restore hua: ${item.name}`, "restore", { productId: item.id, before: null });
    return item;
  });
  if (out.error) return res.status(404).json({ error: out.error });
  res.json(db.getPublicState());
});

app.delete("/api/trash/:id", requireAuth, async (req, res) => {
  await db.mutate((draft) => {
    const item = draft.trash.find((x) => x.id === req.params.id);
    draft.trash = draft.trash.filter((x) => x.id !== req.params.id);
    if (item) pushEvent(draft, `Hamesha delete hua: ${item.name}`, "perm_delete");
  });
  res.json(db.getPublicState());
});

// Categories
app.post("/api/categories", requireAuth, async (req, res) => {
  const { name, colour, bay } = req.body || {};
  const clean = String(name || "").trim().slice(0, 60);
  if (!clean) return res.status(400).json({ error: "Folder ka naam zaroori hai." });
  const out = await db.mutate((draft) => {
    if (draft.categories.some((c) => c.name.toLowerCase() === clean.toLowerCase())) {
      return { error: "Folder pehle se maujood hai." };
    }
    draft.categories.push({ name: clean, colour: colour || "#075c45", bay: bay === "right" ? "right" : "left" });
    pushEvent(draft, `Naya folder bana: ${clean}`, "category");
  });
  if (out.error) return res.status(400).json({ error: out.error });
  res.json(db.getPublicState());
});

// Commit confirmed AI/UI proposal (rate_change, stock_change, create_bill, khata_entry)
app.post("/api/proposals/commit", requireAuth, async (req, res) => {
  const prop = req.body || {};
  const out = await db.mutate((draft) => {
    if (prop.type === "rate_change") {
      const t = draft.products.find((p) => p.id === prop.productId);
      if (!t) return { error: "Product nahi mila." };
      const before = structuredClone(t);
      if (prop.rateType === "buyPack") t.buyPackPaise = Math.round(Number(prop.newPaise));
      else t.sellPaise = Math.round(Number(prop.newPaise));
      t.updatedAt = new Date().toISOString();
      pushEvent(draft, `${t.name} rate badla`, "rate", { productId: t.id, before });
      return { message: `${t.name} ka naya rate save ho gaya.` };
    }

    if (prop.type === "stock_change") {
      const t = draft.products.find((p) => p.id === prop.productId);
      if (!t) return { error: "Product nahi mila." };
      const before = structuredClone(t);
      t.stock = Number(prop.nextStock);
      t.updatedAt = new Date().toISOString();
      pushEvent(draft, `${t.name} stock: ${before.stock} -> ${t.stock}`, "stock", { productId: t.id, before });
      return { message: `${t.name} ka stock ab ${t.stock} ${t.unit} hai.` };
    }

    if (prop.type === "create_bill") {
      const billNo = `B-${String(draft.bills.length + 1).padStart(4, "0")}`;
      for (const it of (prop.items || [])) {
        const t = draft.products.find((p) => p.id === it.productId);
        if (t) {
          t.stock = Math.max(0, Number((t.stock - it.qty).toFixed(3)));
          t.updatedAt = new Date().toISOString();
        }
      }
      const bill = {
        id: `bill_${crypto.randomBytes(4).toString("hex")}`,
        billNo,
        customerName: prop.customerName || "Cash Customer",
        paymentMode: prop.paymentMode || "cash",
        totalPaise: Math.round(Number(prop.totalPaise)),
        items: prop.items,
        createdAt: new Date().toISOString()
      };
      draft.bills.unshift(bill);

      if (bill.paymentMode === "udhaar" && bill.customerName && bill.customerName !== "Cash Customer") {
        let cust = draft.khataCustomers.find((c) => c.name.toLowerCase() === bill.customerName.toLowerCase());
        if (!cust) {
          cust = { id: `cust_${crypto.randomBytes(4).toString("hex")}`, name: bill.customerName, phone: "", balancePaise: 0, updatedAt: new Date().toISOString() };
          draft.khataCustomers.push(cust);
        }
        cust.balancePaise += bill.totalPaise;
        cust.updatedAt = new Date().toISOString();
        draft.khataEntries.unshift({
          id: `kh_${crypto.randomBytes(4).toString("hex")}`,
          customerId: cust.id,
          customerName: cust.name,
          type: "udhaar",
          amountPaise: bill.totalPaise,
          note: `Bill ${billNo}`,
          billId: bill.id,
          createdAt: new Date().toISOString()
        });
      }
      pushEvent(draft, `Bill ${billNo}: ${bill.customerName} (₹${(bill.totalPaise / 100).toFixed(2)})`, "bill");
      return { message: `Bill ${billNo} save ho gaya aur stock update ho gaya.` };
    }

    if (prop.type === "khata_entry") {
      let cust = draft.khataCustomers.find((c) => c.name.toLowerCase() === String(prop.customerName).toLowerCase());
      if (!cust) {
        cust = { id: `cust_${crypto.randomBytes(4).toString("hex")}`, name: prop.customerName, phone: "", balancePaise: 0, updatedAt: new Date().toISOString() };
        draft.khataCustomers.push(cust);
      }
      const amt = Math.round(Number(prop.amountPaise));
      cust.balancePaise += (prop.entryType === "udhaar" ? amt : -amt);
      cust.updatedAt = new Date().toISOString();
      draft.khataEntries.unshift({
        id: `kh_${crypto.randomBytes(4).toString("hex")}`,
        customerId: cust.id,
        customerName: cust.name,
        type: prop.entryType,
        amountPaise: amt,
        note: prop.note || "",
        createdAt: new Date().toISOString()
      });
      pushEvent(draft, `Khata ${prop.entryType}: ${cust.name} ₹${(amt / 100).toFixed(2)}`, "khata");
      return { message: `${cust.name} ke Khata mein entry save ho gayi.` };
    }

    return { error: "Unknown proposal type." };
  });

  if (out.error) return res.status(400).json({ error: out.error });
  res.json({ state: db.getPublicState(), message: out.result.message });
});

// Undo latest reversible product event
app.post("/api/undo", requireAuth, async (req, res) => {
  const out = await db.mutate((draft) => {
    const idx = draft.events.findIndex((e) => e.undo && e.undo.productId);
    if (idx < 0) return { error: "Undo karne ke liye koi change nahi mila." };
    const ev = draft.events[idx];
    const u = ev.undo;
    if (u.before === null) {
      draft.products = draft.products.filter((p) => p.id !== u.productId);
    } else {
      draft.trash = draft.trash.filter((t) => t.id !== u.productId);
      const pidx = draft.products.findIndex((p) => p.id === u.productId);
      if (pidx >= 0) draft.products[pidx] = structuredClone(u.before);
      else draft.products.push(structuredClone(u.before));
    }
    draft.events.splice(idx, 1);
    return { undone: ev.message };
  });
  if (out.error) return res.status(400).json({ error: out.error });
  res.json({ state: db.getPublicState(), message: `Undo complete: ${out.result.undone}` });
});

// Backup / Restore / Reset
app.get("/api/backup", requireAuth, async (req, res) => {
  await db.mutate((draft) => {
    draft.meta.lastBackupAt = new Date().toISOString();
  });
  res.setHeader("Content-Disposition", "attachment; filename=arif-kirana-pro-backup.json");
  res.json(db.getPublicState());
});

app.post("/api/restore", requireAuth, async (req, res) => {
  const payload = req.body || {};
  if (!Array.isArray(payload.products) || !Array.isArray(payload.categories)) {
    return res.status(400).json({ error: "Invalid backup JSON: products ya categories missing hain." });
  }
  await db.mutate((draft) => {
    draft.products = payload.products;
    draft.categories = payload.categories;
    draft.trash = Array.isArray(payload.trash) ? payload.trash : [];
    draft.bills = Array.isArray(payload.bills) ? payload.bills : [];
    draft.khataCustomers = Array.isArray(payload.khataCustomers) ? payload.khataCustomers : [];
    draft.khataEntries = Array.isArray(payload.khataEntries) ? payload.khataEntries : [];
    pushEvent(draft, "Backup JSON restore hua", "restore");
  });
  res.json(db.getPublicState());
});

app.post("/api/reset", requireAuth, async (req, res) => {
  const { keepShopSeed } = req.body || {};
  const currentCfg = db.getState().shopConfig;
  const fresh = createEmptyState("1234");
  fresh.shopConfig = currentCfg;
  if (!keepShopSeed) {
    fresh.products = [];
  }
  await db.persist(fresh);
  res.json(db.getPublicState());
});

// AI Agent endpoints
app.post("/api/ai/chat", requireAuth, async (req, res) => {
  const { message, context } = req.body || {};
  if (!message || !String(message).trim()) {
    return res.status(400).json({ error: "Message khali hai." });
  }
  const result = await runAiAgent(String(message), db.getState(), context || {});
  res.json(result);
});

app.post("/api/ai/tts", requireAuth, async (req, res) => {
  const { text } = req.body || {};
  if (!text) return res.status(400).json({ error: "Text missing" });
  const audio = await generateGeminiSpeech(String(text));
  if (!audio) return res.status(204).end();
  res.json(audio);
});

// Static PWA assets
app.use(express.static(path.join(__dirname, "public")));

app.get("*", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

const PORT = process.env.PORT || 3000;
db.init().then(() => {
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Arif Kirana Pro v3 listening on port ${PORT} (db=${db.mode})`);
  });
}).catch((err) => {
  console.error("Failed to initialize database:", err);
  process.exit(1);
});
