#!/usr/bin/env node
// 餐厅数据库双向同步工具：
// 1. 上传本地 JSON 到 Supabase: SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/sync-restaurants.mjs push
// 2. 拉取 Supabase 最新库到本地: SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/sync-restaurants.mjs pull
// 3. push 时加 --prune 会删除云端有、本地 JSON 已删掉的餐厅

import { readFile, writeFile } from "node:fs/promises";

const mode = process.argv[2] || "push";
const prune = process.argv.includes("--prune");
const supabaseUrl = process.env.SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !serviceKey || !["push", "pull"].includes(mode)) {
  console.error("用法: SUPABASE_URL=https://xxx.supabase.co SUPABASE_SERVICE_ROLE_KEY=xxx node scripts/sync-restaurants.mjs [push|pull]");
  process.exit(1);
}

const headers = {
  apikey: serviceKey,
  Authorization: `Bearer ${serviceKey}`,
  "Content-Type": "application/json"
};

if (mode === "push") {
  const list = JSON.parse(await readFile("data/restaurants.json", "utf8"));
  const rows = list.map((r) => ({
    id: r.id,
    name: r.name,
    name_zh: r.nameZh || r.name,
    zone: r.zone,
    cuisine: r.cuisine,
    rating: Number.isFinite(r.rating) ? r.rating : null,
    unavailable: Boolean(r.unavailable),
    status_note: r.statusNote || null,
    last_verified_at: /^\d{4}-\d{2}-\d{2}/.test(r.menuEvidence?.checked || "") ? r.menuEvidence.checked.slice(0, 10) : null,
    payload: r
  }));

  const endpoint = new URL("/rest/v1/eat_restaurants?on_conflict=id", supabaseUrl);
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { ...headers, Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify(rows)
  });

  if (!res.ok) {
    console.error("上传失败:", res.status, await res.text());
    process.exit(1);
  }
  if (prune) {
    const ids = rows.map((row) => row.id);
    const remove = new URL("/rest/v1/eat_restaurants", supabaseUrl);
    remove.searchParams.set("id", `not.in.(${ids.map((id) => `"${id}"`).join(",")})`);
    const removed = await fetch(remove, { method: "DELETE", headers: { ...headers, Prefer: "return=representation" } });
    if (!removed.ok) {
      console.error("清理云端旧餐厅失败:", removed.status, await removed.text());
      process.exit(1);
    }
    console.log(`🧹 已删除云端 ${(await removed.json()).length} 家本地已不存在的餐厅`);
  }
  console.log(`✅ 已成功同步 ${rows.length} 家餐厅至 Supabase public.eat_restaurants！`);
} else {
  const endpoint = new URL("/rest/v1/eat_restaurants?select=payload&order=id.asc", supabaseUrl);
  const res = await fetch(endpoint, { headers });
  if (!res.ok) {
    console.error("拉取失败:", res.status, await res.text());
    process.exit(1);
  }
  const rows = await res.json();
  // 保持本地文件原有顺序，新增的店按 id 追加在末尾，避免 pull 后整份文件重排。
  let localOrder = [];
  try {
    localOrder = JSON.parse(await readFile("data/restaurants.json", "utf8")).map((r) => r.id);
  } catch {}
  const rank = new Map(localOrder.map((id, index) => [id, index]));
  const list = rows.map((row) => row.payload)
    .sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity) || String(a.id).localeCompare(String(b.id)));
  await writeFile("data/restaurants.json", JSON.stringify(list, null, 2) + "\n", "utf8");
  console.log(`✅ 已从 Supabase 拉取 ${list.length} 家最新餐厅并更新 data/restaurants.json！`);
}
