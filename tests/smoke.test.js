import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ShopDatabase, calcMetrics, fuzzySearchProducts } from "../db.js";
import { runLocalFallbackAgent } from "../ai-agent.js";

const dbPath = path.join(process.cwd(), "data", "local-db.json");
if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);

const db = new ShopDatabase();
await db.init();
const st = db.getState();

assert.equal(st.app, "ArifKiranaPro");
assert.ok(st.products.length >= 15, "Initial shop photo catalog seeded");

const takatak = fuzzySearchProducts("takatak", st.products);
assert.ok(takatak.length >= 1, "Takatak found");
const met = calcMetrics(takatak[0]);
assert.ok(met.unitInPaise > 0 && met.marginPaise > 0, "Positive margin on Takatak");

// Test AI fallback agent: rate query, bill proposal, khata proposal, 3D nav
const r1 = runLocalFallbackAgent("Takatak ka rate batao", st);
assert.ok(r1.reply.includes("Takatak"), "AI fallback rate query");

const r2 = runLocalFallbackAgent("Ramesh ko 2 Takatak ka bill banao", st);
assert.equal(r2.pendingProposal?.type, "create_bill");

const r3 = runLocalFallbackAgent("Ramesh 150 udhaar", st);
assert.equal(r3.pendingProposal?.type, "khata_entry");

const r4 = runLocalFallbackAgent("3D fridge dikhao", st);
assert.equal(r4.uiAction?.tab, "shop3d");
assert.equal(r4.uiAction?.vantage, "right_fridge");

console.log("ALL SMOKE TESTS PASSED!");
