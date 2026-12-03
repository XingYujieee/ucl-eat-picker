#!/usr/bin/env node
// 把 data/ucl-dishes 和 data/dish-photos 里被餐厅库引用的菜图上传到 Supabase Storage 公共桶，
// 之后用 PHOTO_BASE_URL 构建，菜图就不再塞进 Worker 包。
//   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/upload-photos.mjs
//   PHOTO_BASE_URL=$SUPABASE_URL/storage/v1/object/public/dish-photos/ node scripts/build.mjs
import { readFile } from "node:fs/promises";

const supabaseUrl = process.env.SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const bucket = process.env.PHOTO_BUCKET || "dish-photos";
if (!supabaseUrl || !serviceKey) {
  console.error("用法: SUPABASE_URL=https://xxx.supabase.co SUPABASE_SERVICE_ROLE_KEY=xxx node scripts/upload-photos.mjs");
  process.exit(1);
}
const headers = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` };

const created = await fetch(new URL("/storage/v1/bucket", supabaseUrl), {
  method: "POST",
  headers: { ...headers, "Content-Type": "application/json" },
  body: JSON.stringify({ id: bucket, name: bucket, public: true, allowed_mime_types: ["image/webp"] })
});
if (!created.ok && ![400, 409].includes(created.status)) {
  console.error("创建存储桶失败:", created.status, await created.text());
  process.exit(1);
}

const list = JSON.parse(await readFile("data/restaurants.json", "utf8"));
const paths = [...new Set(list.flatMap((r) => (r.signatureDishes || []).map((d) => d.photo?.url))
  .filter((url) => /^\.\/data\/(ucl-dishes|dish-photos)\/[\w-]+\.webp$/.test(url || "")))];

let done = 0;
for (const path of paths) {
  const key = path.slice("./data/".length);
  const response = await fetch(new URL(`/storage/v1/object/${bucket}/${key}`, supabaseUrl), {
    method: "POST",
    headers: { ...headers, "Content-Type": "image/webp", "x-upsert": "true", "Cache-Control": "max-age=86400" },
    body: await readFile(path.slice(2))
  });
  if (!response.ok) {
    console.error(`上传 ${key} 失败:`, response.status, await response.text());
    process.exit(1);
  }
  done += 1;
}
console.log(`✅ 已上传 ${done} 张菜图。构建时设置：`);
console.log(`PHOTO_BASE_URL=${supabaseUrl.replace(/\/$/, "")}/storage/v1/object/public/${bucket}/`);
