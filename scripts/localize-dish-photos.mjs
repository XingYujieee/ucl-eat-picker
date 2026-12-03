#!/usr/bin/env node
// 把 restaurants.json 里的外链菜图保存到本地托管，保留原来的 source 链接。
//
// 第 1 步（在能上网的电脑上）：node scripts/localize-dish-photos.mjs download
//   逐张下载到 data/dish-photos/raw/<餐厅id>-<序号>.<原扩展名>，失败的会列出来。
// 第 2 步（需要 ffmpeg）：node scripts/localize-dish-photos.mjs convert
//   转成最长边 420px（和原有菜图一致） 的 webp，写到 data/dish-photos/<餐厅id>-<序号>.webp，
//   并把 restaurants.json 里的 photo.url 改成本地路径（原外链记到 photo.originalUrl）。
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import path from "node:path";

const mode = process.argv[2];
const RAW_DIR = "data/dish-photos/raw";
const OUT_DIR = "data/dish-photos";
const list = JSON.parse(await readFile("data/restaurants.json", "utf8"));

const remote = [];
for (const restaurant of list) {
  (restaurant.signatureDishes || []).forEach((dish, index) => {
    const url = dish.photo?.url;
    if (typeof url === "string" && /^https?:\/\//.test(url)) remote.push({ restaurant, dish, index, url });
  });
}
const baseName = ({ restaurant, index }) => `${restaurant.id}-${index + 1}`.replace(/[^\w-]/g, "_");

if (mode === "download") {
  await mkdir(RAW_DIR, { recursive: true });
  const failed = [];
  const existing = await readdir(RAW_DIR);
  for (const item of remote) {
    if (existing.some((file) => file.startsWith(baseName(item) + "."))) continue;
    try {
      const response = await fetch(item.url, {
        headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
          Accept: "image/avif,image/webp,image/*,*/*;q=0.8", Referer: new URL(item.url).origin + "/" },
        signal: AbortSignal.timeout(60000)
      });
      const type = response.headers.get("content-type") || "";
      if (!response.ok || !type.startsWith("image/")) throw new Error(`${response.status} ${type}`);
      const ext = type.split("/")[1].split(";")[0].replace("jpeg", "jpg").replace("svg+xml", "svg");
      await writeFile(path.join(RAW_DIR, `${baseName(item)}.${ext}`), Buffer.from(await response.arrayBuffer()));
      process.stdout.write(".");
    } catch (error) {
      failed.push(`${item.restaurant.id} #${item.index + 1} ${item.url} → ${error.message}`);
      process.stdout.write("x");
    }
  }
  console.log(`\n下载完成：${remote.length - failed.length}/${remote.length}`);
  if (failed.length) console.log("失败：\n" + failed.join("\n"));
} else if (mode === "convert") {
  const raws = await readdir(RAW_DIR).catch(() => []);
  let converted = 0;
  for (const item of remote) {
    const raw = raws.find((file) => file.startsWith(baseName(item) + "."));
    if (!raw) continue;
    const input = path.join(RAW_DIR, raw);
    if ((await stat(input)).size < 500) continue;
    const output = path.join(OUT_DIR, `${baseName(item)}.webp`);
    try {
      execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", input,
        "-vf", "scale='min(420,iw)':'min(420,ih)':force_original_aspect_ratio=decrease",
        "-frames:v", "1", "-c:v", "libwebp", "-quality", "72", output]);
    } catch {
      // ffmpeg 读不了的格式（如 AVIF）交给 Pillow。
      try {
        execFileSync("python3", ["-c", "import sys; from PIL import Image; im=Image.open(sys.argv[1]); im=im.convert('RGBA' if 'A' in im.getbands() or 'transparency' in im.info else 'RGB'); "
          + "im.thumbnail((420,420)); im.save(sys.argv[2], 'WEBP', quality=72)", input, output]);
      } catch {
        console.warn(`跳过 ${raw}：ffmpeg 和 Pillow 都无法转换`);
        continue;
      }
    }
    item.dish.photo.originalUrl = item.url;
    item.dish.photo.url = "./" + output;
    converted += 1;
  }
  await writeFile("data/restaurants.json", JSON.stringify(list, null, 2) + "\n", "utf8");
  console.log(`已转换 ${converted} 张，剩余外链 ${remote.length - converted} 张。`);
} else {
  console.log("用法：node scripts/localize-dish-photos.mjs download | convert");
  console.log(`当前还有 ${remote.length} 张外链菜图。`);
}
