import { GoogleGenAI } from "@google/genai";
import { calcMetrics, fuzzySearchProducts, normalizeText } from "./db.js";

const SYSTEM_INSTRUCTION = `Tum Arif Kirana Store (owner: Arif Bhai) ke smart, friendly Hindi/Hinglish dukaan assistant ho.
Tum bilkul ek samajhdar insaan ki tarah natural Hinglish (Latin script mein, jaise "Arif Bhai, Takatak 5 wala ka OUT ₹5 hai aur margin ₹0.80 hai") baat karte ho.
Rules:
1. Hamesha tools use karke real database se rate, stock, bill, aur Khata check karo. Kabhi bhi numbers ya prices andaze se mat banao.
2. Koi bhi rate badalna, stock badalna, naya product add karna, bill banana, ya Khata entry karna HAMESHA pehle propose_* tool se preview banao — bina Arif Bhai ke confirm kiye kuch save mat karo.
3. Short, clear aur warm Hinglish mein jawab do taaki voice mein sunne par accha lage.`;

const TOOLS = [
  {
    type: "function",
    name: "search_products",
    description: "Search products in Arif Kirana database by name, alias, or category to get IN, OUT, margin, and stock.",
    parameters: {
      type: "object",
      properties: { query: { type: "string", description: "Product name, brand, or category. Empty for top products." } },
      required: ["query"]
    }
  },
  {
    type: "function",
    name: "list_low_stock_and_loss",
    description: "Get all products that are low in stock or making a loss (Nuksaan).",
    parameters: { type: "object", properties: {} }
  },
  {
    type: "function",
    name: "get_daily_hisaab",
    description: "Get today's shop summary: product count, low stock, loss items, today's bills total, and total Khata Udhaar.",
    parameters: { type: "object", properties: {} }
  },
  {
    type: "function",
    name: "list_khata",
    description: "Look up customer Udhaar/Khata balances.",
    parameters: {
      type: "object",
      properties: { customer_name: { type: "string", description: "Customer name filter or empty for all." } }
    }
  },
  {
    type: "function",
    name: "propose_rate_change",
    description: "Propose changing a product's OUT selling rate or Peti IN purchase price. Returns a confirmation preview.",
    parameters: {
      type: "object",
      properties: {
        product_name: { type: "string" },
        rate_type: { type: "string", enum: ["sell", "buyPack"] },
        new_price_rupees: { type: "number" }
      },
      required: ["product_name", "rate_type", "new_price_rupees"]
    }
  },
  {
    type: "function",
    name: "propose_stock_change",
    description: "Propose adding, subtracting, or setting a product's stock. unit_mode='peti' multiplies by packQty.",
    parameters: {
      type: "object",
      properties: {
        product_name: { type: "string" },
        operation: { type: "string", enum: ["add", "subtract", "set"] },
        quantity: { type: "number" },
        unit_mode: { type: "string", enum: ["unit", "peti"] }
      },
      required: ["product_name", "operation", "quantity", "unit_mode"]
    }
  },
  {
    type: "function",
    name: "propose_create_bill",
    description: "Propose creating a quick customer bill (Kaccha Bill) and deducting stock. If payment_mode='udhaar', also adds to customer Khata.",
    parameters: {
      type: "object",
      properties: {
        customer_name: { type: "string" },
        payment_mode: { type: "string", enum: ["cash", "upi", "udhaar"] },
        items: {
          type: "array",
          items: {
            type: "object",
            properties: {
              product_name: { type: "string" },
              quantity: { type: "number" }
            },
            required: ["product_name", "quantity"]
          }
        }
      },
      required: ["payment_mode", "items"]
    }
  },
  {
    type: "function",
    name: "propose_khata_entry",
    description: "Propose recording Udhaar (credit given) or Jama (payment received) for a customer.",
    parameters: {
      type: "object",
      properties: {
        customer_name: { type: "string" },
        entry_type: { type: "string", enum: ["udhaar", "jama"] },
        amount_rupees: { type: "number" },
        note: { type: "string" }
      },
      required: ["customer_name", "entry_type", "amount_rupees"]
    }
  },
  {
    type: "function",
    name: "control_ui",
    description: "Open a tab (dukaan, shop3d, billing, khata, database, map, settings) or focus a 3D shop zone (front, left_counter, right_fridge, ladi).",
    parameters: {
      type: "object",
      properties: {
        tab: { type: "string", enum: ["dukaan", "shop3d", "billing", "khata", "database", "map", "settings"] },
        vantage: { type: "string", enum: ["front", "left_counter", "right_fridge", "ladi"] }
      }
    }
  }
];

function rs(paise) {
  const v = Number((paise / 100).toFixed(2));
  return Number.isInteger(v) ? `₹${v}` : `₹${v.toFixed(2)}`;
}

function executeTool(name, args, state) {
  let pendingProposal = null;
  let uiAction = null;

  if (name === "search_products") {
    const q = String(args.query || "").trim();
    const list = q ? fuzzySearchProducts(q, state.products) : state.products.slice(0, 10);
    return {
      result: list.slice(0, 8).map((p) => {
        const m = calcMetrics(p);
        return {
          id: p.id, name: p.name, category: p.category, unit: p.unit, packQty: p.packQty,
          buyPackRs: Number((p.buyPackPaise / 100).toFixed(2)),
          unitInRs: Number((m.unitInPaise / 100).toFixed(2)),
          outRs: Number((p.sellPaise / 100).toFixed(2)),
          marginRs: Number((m.marginPaise / 100).toFixed(2)),
          stock: p.stock, isLow: m.isLow, isLoss: m.isLoss, zone: p.zone
        };
      }),
      pendingProposal,
      uiAction
    };
  }

  if (name === "list_low_stock_and_loss") {
    const low = state.products.filter((p) => p.stock <= p.lowStockLevel).map((p) => ({ name: p.name, stock: p.stock, unit: p.unit }));
    const loss = state.products.filter((p) => calcMetrics(p).isLoss).map((p) => ({ name: p.name, marginRs: Number((calcMetrics(p).marginPaise / 100).toFixed(2)) }));
    return { result: { lowStock: low, lossItems: loss }, pendingProposal, uiAction };
  }

  if (name === "get_daily_hisaab") {
    const today = new Date().toISOString().slice(0, 10);
    const todayBills = state.bills.filter((b) => (b.createdAt || "").startsWith(today));
    const totalSalesPaise = todayBills.reduce((s, b) => s + b.totalPaise, 0);
    const totalUdhaarPaise = state.khataCustomers.reduce((s, c) => s + Math.max(0, c.balancePaise), 0);
    return {
      result: {
        totalProducts: state.products.length,
        lowStockCount: state.products.filter((p) => p.stock <= p.lowStockLevel).length,
        lossCount: state.products.filter((p) => calcMetrics(p).isLoss).length,
        todayBillsCount: todayBills.length,
        todaySalesRs: Number((totalSalesPaise / 100).toFixed(2)),
        totalKhataReceivableRs: Number((totalUdhaarPaise / 100).toFixed(2))
      },
      pendingProposal,
      uiAction
    };
  }

  if (name === "list_khata") {
    const q = normalizeText(args.customer_name || "");
    const list = q
      ? state.khataCustomers.filter((c) => normalizeText(c.name).includes(q))
      : state.khataCustomers;
    return {
      result: list.map((c) => ({ name: c.name, phone: c.phone, balanceRs: Number((c.balancePaise / 100).toFixed(2)) })),
      pendingProposal,
      uiAction
    };
  }

  if (name === "propose_rate_change") {
    const matches = fuzzySearchProducts(args.product_name, state.products);
    if (!matches.length) return { result: { error: `'${args.product_name}' nahi mila.` }, pendingProposal, uiAction };
    const p = matches[0];
    const newPaise = Math.round(Number(args.new_price_rupees) * 100);
    if (newPaise < 0 || Number.isNaN(newPaise)) return { result: { error: "Rate 0 ya usse zyada hona chahiye." }, pendingProposal, uiAction };
    pendingProposal = {
      type: "rate_change",
      productId: p.id,
      rateType: args.rate_type,
      newPaise,
      title: `${p.name} ka ${args.rate_type === "buyPack" ? "Peti IN" : "OUT"} rate badlein?`,
      diffText: args.rate_type === "buyPack"
        ? `Peti IN: ${rs(p.buyPackPaise)} -> ${rs(newPaise)} (per ${p.unit} IN: ${rs(newPaise / p.packQty)})`
        : `OUT rate: ${rs(p.sellPaise)} -> ${rs(newPaise)}`
    };
    return { result: { previewCreated: true, diffText: pendingProposal.diffText }, pendingProposal, uiAction };
  }

  if (name === "propose_stock_change") {
    const matches = fuzzySearchProducts(args.product_name, state.products);
    if (!matches.length) return { result: { error: `'${args.product_name}' nahi mila.` }, pendingProposal, uiAction };
    const p = matches[0];
    const delta = args.unit_mode === "peti" ? Number(args.quantity) * p.packQty : Number(args.quantity);
    let nextStock = p.stock;
    if (args.operation === "add") nextStock = p.stock + delta;
    else if (args.operation === "subtract") nextStock = p.stock - delta;
    else nextStock = delta;
    if (nextStock < 0 || Number.isNaN(nextStock)) {
      return { result: { error: `Stock 0 se kam nahi ho sakta (abhi ${p.stock} ${p.unit} hai).` }, pendingProposal, uiAction };
    }
    pendingProposal = {
      type: "stock_change",
      productId: p.id,
      nextStock,
      title: `${p.name} ka stock badlein?`,
      diffText: `Stock: ${p.stock} -> ${nextStock} ${p.unit}`
    };
    return { result: { previewCreated: true, diffText: pendingProposal.diffText }, pendingProposal, uiAction };
  }

  if (name === "propose_create_bill") {
    const resolvedItems = [];
    let totalPaise = 0;
    for (const it of (args.items || [])) {
      const m = fuzzySearchProducts(it.product_name, state.products);
      if (!m.length) return { result: { error: `Bill item '${it.product_name}' nahi mila.` }, pendingProposal, uiAction };
      const p = m[0];
      const qty = Number(it.quantity) || 1;
      const linePaise = Math.round(p.sellPaise * qty);
      totalPaise += linePaise;
      resolvedItems.push({ productId: p.id, name: p.name, unit: p.unit, qty, sellPaise: p.sellPaise, linePaise });
    }
    if (!resolvedItems.length) return { result: { error: "Bill mein kam se kam 1 item chahiye." }, pendingProposal, uiAction };
    const cust = String(args.customer_name || "Cash Customer").trim();
    pendingProposal = {
      type: "create_bill",
      customerName: cust,
      paymentMode: args.payment_mode || "cash",
      items: resolvedItems,
      totalPaise,
      title: `Kaccha Bill save karein (${cust})?`,
      diffText: resolvedItems.map((i) => `${i.name} x ${i.qty} = ${rs(i.linePaise)}`).join("\n") +
        `\nTotal: ${rs(totalPaise)} (${args.payment_mode || "cash"})`
    };
    return { result: { previewCreated: true, diffText: pendingProposal.diffText }, pendingProposal, uiAction };
  }

  if (name === "propose_khata_entry") {
    const amountPaise = Math.round(Number(args.amount_rupees) * 100);
    if (!(amountPaise > 0)) return { result: { error: "Amount 0 se zyada hona chahiye." }, pendingProposal, uiAction };
    const cust = String(args.customer_name || "").trim();
    if (!cust) return { result: { error: "Customer ka naam bataiye." }, pendingProposal, uiAction };
    pendingProposal = {
      type: "khata_entry",
      customerName: cust,
      entryType: args.entry_type,
      amountPaise,
      note: String(args.note || "").trim(),
      title: `Khata entry save karein (${cust})?`,
      diffText: `${cust}: ${args.entry_type === "udhaar" ? "Udhaar (+)" : "Jama (-)"} ${rs(amountPaise)}${args.note ? ` (${args.note})` : ""}`
    };
    return { result: { previewCreated: true, diffText: pendingProposal.diffText }, pendingProposal, uiAction };
  }

  if (name === "control_ui") {
    uiAction = { tab: args.tab || null, vantage: args.vantage || null };
    return { result: { ok: true, ...uiAction }, pendingProposal, uiAction };
  }

  return { result: { error: `Unknown tool: ${name}` }, pendingProposal, uiAction };
}

// Local Hinglish smart fallback when GEMINI_API_KEY is missing or offline
export function runLocalFallbackAgent(message, state, context = {}) {
  const norm = normalizeText(message);
  let lastProductId = context.lastProductId || null;

  if (/\b(shop|3d|dukaan 3d|fridge|counter|ladi)\b/.test(norm) && /\b(dikhao|kholo|view|dekho)\b/.test(norm)) {
    const vantage = norm.includes("fridge") ? "right_fridge" : (norm.includes("counter") ? "left_counter" : (norm.includes("ladi") ? "ladi" : "front"));
    return { reply: "Ji Arif Bhai, 3D Dukaan view khol diya hai.", uiAction: { tab: "shop3d", vantage }, pendingProposal: null, engine: "local-fallback", lastProductId };
  }
  if (/\b(map|location|rasta|pata)\b/.test(norm) && /\b(dikhao|kholo|batao)\b/.test(norm)) {
    return { reply: `Dukaan ka map khol diya hai: ${state.shopConfig.mapAddress}.`, uiAction: { tab: "map" }, pendingProposal: null, engine: "local-fallback", lastProductId };
  }
  if (/\b(hisaab|summary|aaj ka)\b/.test(norm)) {
    const { result } = executeTool("get_daily_hisaab", {}, state);
    return {
      reply: `Aaj ka hisaab: ${result.totalProducts} products, ${result.lowStockCount} low stock, ${result.lossCount} Nuksaan items. Aaj ke ${result.todayBillsCount} bills (${rs(Math.round(result.todaySalesRs * 100))}), aur kul Udhaar ₹${result.totalKhataReceivableRs} baaki hai.`,
      uiAction: null, pendingProposal: null, engine: "local-fallback", lastProductId
    };
  }
  if (/\b(low stock|kam kya hai|khatam)\b/.test(norm)) {
    const { result } = executeTool("list_low_stock_and_loss", {}, state);
    const lowStr = result.lowStock.length ? result.lowStock.map((x) => `${x.name} (${x.stock} ${x.unit})`).join(", ") : "koi nahi";
    return { reply: `Low stock items: ${lowStr}.`, uiAction: null, pendingProposal: null, engine: "local-fallback", lastProductId };
  }
  if (/\b(bill|kaccha bill)\b/.test(norm) && /\d/.test(norm)) {
    const nums = norm.match(/\d+(\.\d+)?/g) || ["1"];
    const qty = parseFloat(nums[0]);
    const koMatch = norm.match(/^([a-z\s]+?)\s+ko\s+/);
    const custName = koMatch ? koMatch[1].trim().replace(/\b\w/g, (c) => c.toUpperCase()) : "Cash Customer";
    const afterKo = koMatch ? norm.slice(koMatch[0].length) : norm;
    const words = afterKo.replace(/\b(bill|banao|ka|ke|ko|aur|ek|kaccha)\b/g, " ").replace(/\d+/g, " ").trim();
    const m = fuzzySearchProducts(words, state.products);
    if (m.length) {
      const { pendingProposal } = executeTool("propose_create_bill", { customer_name: custName, payment_mode: "cash", items: [{ product_name: m[0].name, quantity: qty }] }, state);
      return { reply: `Bill preview taiyaar hai: ${pendingProposal.diffText}. Save karein?`, uiAction: { tab: "billing" }, pendingProposal, engine: "local-fallback", lastProductId: m[0].id };
    }
  }
  if (/\b(udhaar|jama|khata)\b/.test(norm) && /\d/.test(norm)) {
    const amt = parseFloat((norm.match(/\d+(\.\d+)?/) || ["0"])[0]);
    const isJama = norm.includes("jama");
    const cname = norm.replace(/\b(udhaar|jama|khata|mein|likho|karo|ka|ke|ki|rs|rupaye)\b/g, " ").replace(/\d+(\.\d+)?/g, " ").trim() || "Customer";
    const { pendingProposal } = executeTool("propose_khata_entry", { customer_name: cname, entry_type: isJama ? "jama" : "udhaar", amount_rupees: amt }, state);
    return { reply: `${pendingProposal.title} Confirm karne ke liye 'Haan, save karo' dabayein.`, uiAction: { tab: "khata" }, pendingProposal, engine: "local-fallback", lastProductId };
  }
  if (/\b(rate|bhav|daam|price)\b/.test(norm) && /\b(kar do|badlo|set)\b/.test(norm) && /\d/.test(norm)) {
    const nums = norm.match(/\d+(\.\d+)?/g) || [];
    const newRs = parseFloat(nums[nums.length - 1]);
    const isBuy = /\b(in|peti|kharid)\b/.test(norm) && !/\bout\b/.test(norm);
    const cleaned = norm.replace(/\b(iska|uska|ka|ki|ke|rate|bhav|daam|price|out|in|peti|kar|do|badlo|set)\b/g, " ").replace(/\d+(\.\d+)?/g, " ").trim();
    const targetName = cleaned || (lastProductId && state.products.find((p) => p.id === lastProductId)?.name) || "";
    const { result, pendingProposal } = executeTool("propose_rate_change", { product_name: targetName, rate_type: isBuy ? "buyPack" : "sell", new_price_rupees: newRs }, state);
    return { reply: result.error || `${pendingProposal.title} Preview check karein.`, uiAction: null, pendingProposal, engine: "local-fallback", lastProductId: pendingProposal?.productId || lastProductId };
  }
  if (/\b(aayi|aaya|kam karo|stock)\b/.test(norm) && /\d/.test(norm)) {
    const nums = norm.match(/\d+(\.\d+)?/g) || [];
    const qty = parseFloat(nums[nums.length - 1]);
    const op = /\b(kam|gaya|bik)\b/.test(norm) ? "subtract" : (/\b(aayi|aaya|mila)\b/.test(norm) ? "add" : "set");
    const unitMode = /\b(peti|pack)\b/.test(norm) ? "peti" : "unit";
    const cleaned = norm.replace(/\b(ka|ki|ke|stock|peti|packet|aayi|aaya|hain|hai|kam|karo|kar|do|kal)\b/g, " ").replace(/\d+(\.\d+)?/g, " ").trim();
    const targetName = cleaned || (lastProductId && state.products.find((p) => p.id === lastProductId)?.name) || "";
    const { result, pendingProposal } = executeTool("propose_stock_change", { product_name: targetName, operation: op, quantity: qty, unit_mode: unitMode }, state);
    return { reply: result.error || `${pendingProposal.title} Preview check karein.`, uiAction: null, pendingProposal, engine: "local-fallback", lastProductId: pendingProposal?.productId || lastProductId };
  }

  // Default: product lookup
  const cleanedQ = norm.replace(/\b(ka|ki|ke|rate|bhav|daam|price|stock|batao|dikhao|aur|iska|uska|kaise|nikla)\b/g, " ").trim();
  const matches = cleanedQ
    ? fuzzySearchProducts(cleanedQ, state.products)
    : (lastProductId ? state.products.filter((p) => p.id === lastProductId) : []);

  if (matches.length) {
    const p = matches[0];
    const m = calcMetrics(p);
    return {
      reply: `${p.name}: Peti ₹${(p.buyPackPaise / 100).toFixed(0)}/${p.packQty} = ${rs(m.unitInPaise)} IN, OUT ${rs(p.sellPaise)}, ${m.isLoss ? "Nuksaan" : "margin"} ${rs(m.marginPaise)} per ${p.unit}. Stock: ${p.stock} ${p.unit}.`,
      uiAction: null,
      pendingProposal: null,
      engine: "local-fallback",
      lastProductId: p.id
    };
  }

  return {
    reply: "Arif Bhai, kis product ka rate, stock, bill ya Khata dekhna hai? Jaise: 'Takatak ka rate batao', 'Sprite ki 2 peti aayi', ya 'Ramesh 100 udhaar'.",
    uiAction: null,
    pendingProposal: null,
    engine: "local-fallback",
    lastProductId
  };
}

export async function runAiAgent(message, state, context = {}) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return runLocalFallbackAgent(message, state, context);
  }

  const client = new GoogleGenAI({ apiKey });
  const modelsToTry = ["gemini-4-hydrogen", "gemini-3.5-flash-lite"];
  let lastErr = null;

  for (const modelName of modelsToTry) {
    try {
      let pendingProposal = null;
      let uiAction = null;

      let interaction = await client.interactions.create({
        model: modelName,
        system_instruction: SYSTEM_INSTRUCTION,
        previous_interaction_id: context.previousInteractionId || undefined,
        input: message,
        tools: TOOLS
      });

      // Tool-calling loop (max 4 steps)
      for (let turn = 0; turn < 4; turn++) {
        const calls = (interaction.steps || []).filter((s) => s.type === "function_call");
        if (!calls.length) break;

        const results = calls.map((fc) => {
          const exec = executeTool(fc.name, fc.arguments || {}, state);
          if (exec.pendingProposal) pendingProposal = exec.pendingProposal;
          if (exec.uiAction) uiAction = exec.uiAction;
          return {
            type: "function_result",
            name: fc.name,
            call_id: fc.id,
            result: [{ type: "text", text: JSON.stringify(exec.result) }]
          };
        });

        interaction = await client.interactions.create({
          model: modelName,
          system_instruction: SYSTEM_INSTRUCTION,
          previous_interaction_id: interaction.id,
          input: results,
          tools: TOOLS
        });
      }

      return {
        reply: interaction.output_text || "Ji Arif Bhai, samajh gaya.",
        interactionId: interaction.id,
        pendingProposal,
        uiAction,
        engine: modelName,
        lastProductId: pendingProposal?.productId || context.lastProductId || null
      };
    } catch (err) {
      lastErr = err;
    }
  }

  const fb = runLocalFallbackAgent(message, state, context);
  if (lastErr) fb.aiNote = `Gemini API fallback: ${lastErr.message}`;
  return fb;
}

export async function generateGeminiSpeech(text) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  try {
    const client = new GoogleGenAI({ apiKey });
    const resp = await client.interactions.create({
      model: "gemini-3.8-flash-tts",
      input: `Speak naturally in warm friendly Hinglish for an Indian shopkeeper: ${text}`,
      response_modalities: ["audio"]
    });
    if (resp.output_audio?.data) {
      return {
        data: resp.output_audio.data,
        mimeType: resp.output_audio.mime_type || "audio/wav"
      };
    }
    return null;
  } catch {
    return null;
  }
}
