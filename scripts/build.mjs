import { mkdir, readFile, writeFile } from "node:fs/promises";

// 默认把菜图以 base64 打进 Worker。设置 PHOTO_BASE_URL（例如 Supabase Storage 公共桶地址）后，
// 菜图改从外部地址加载，Worker 只保留页面、脚本和餐厅库，体积会小很多。
const photoBase = process.env.PHOTO_BASE_URL ? process.env.PHOTO_BASE_URL.replace(/\/?$/, "/") : null;
if (photoBase && !/^https:\/\//.test(photoBase)) throw new Error("PHOTO_BASE_URL 必须是 https 地址");

const assetFiles = {
  "/": ["text/html", "index.html"],
  "/css/styles.css": ["text/css", "css/styles.css"],
  "/css/overlays.css": ["text/css", "css/overlays.css"],
  "/css/experience.css": ["text/css", "css/experience.css"],
  "/css/guide.css": ["text/css", "css/guide.css"],
  "/js/sync.js": ["text/javascript", "js/sync.js"],
  "/js/taste.js": ["text/javascript", "js/taste.js"],
  "/js/mascot.js": ["text/javascript", "js/mascot.js"],
  "/js/guide.js": ["text/javascript", "js/guide.js"],
  "/js/app.js": ["text/javascript", "js/app.js"],
  "/js/draw.js": ["text/javascript", "js/draw.js"],
  "/js/swipe.js": ["text/javascript", "js/swipe.js"],
  "/js/render-motion.js": ["text/javascript", "js/render-motion.js"],
  "/js/render.js": ["text/javascript", "js/render.js"],
  "/fonts/OFL-Baloo2.txt": ["text/plain", "fonts/OFL-Baloo2.txt"],
  "/fonts/OFL-ZCOOL-KuaiLe.txt": ["text/plain", "fonts/OFL-ZCOOL-KuaiLe.txt"],
  "/data/restaurants.json": ["application/json", "data/restaurants.json"]
};

const rewritePhoto = (url) => photoBase && url?.startsWith("./data/") ? photoBase + url.slice("./data/".length) : url;

const assets = Object.fromEntries(await Promise.all(Object.entries(assetFiles).map(async ([route, [type, path]]) => {
  let source = await readFile(path, "utf8");
  if (route === "/") source = source.replace("</head>", '  <meta name="room-api" content="/api/rooms">\n</head>');
  if (route === "/data/restaurants.json" && photoBase) {
    source = JSON.stringify(JSON.parse(source).map((restaurant) => ({
      ...restaurant,
      signatureDishes: (restaurant.signatureDishes || []).map((dish) =>
        dish.photo?.url ? { ...dish, photo: { ...dish.photo, url: rewritePhoto(dish.photo.url) } } : dish)
    })));
  }
  return [route, [type + "; charset=utf-8", source]];
})));
assets["/index.html"] = assets["/"];

for (const file of ["zcool-kuaile-ui.woff2", "baloo2-latin.woff2"]) {
  const path = "/fonts/" + file;
  assets[path] = ["font/woff2", (await readFile(path.slice(1))).toString("base64")];
}

const restaurants = JSON.parse(await readFile("data/restaurants.json", "utf8"));
const photoPaths = new Set(restaurants.flatMap((restaurant) =>
  (restaurant.signatureDishes || []).map((dish) => dish.photo?.url)
    .filter((url) => url?.startsWith("./data/"))
));
for (const path of photoPaths) {
  if (!/^\.\/data\/(ucl-dishes|dish-photos)\/[\w-]+\.webp$/.test(path)) throw new Error("Unexpected photo path: " + path);
  const bytes = await readFile(path);
  if (!photoBase) assets[path.slice(1)] = ["image/webp", bytes.toString("base64")];
}

const worker = await readFile("worker/index.mjs", "utf8");
const bundle = "const assets = " + JSON.stringify(assets) + ";\n"
  + "const PHOTO_BASE = " + JSON.stringify(photoBase) + ";\n" + worker;
await mkdir("dist/server", { recursive: true });
await writeFile("dist/server/index.js", bundle);
try {
  const hosting = await readFile(".openai/hosting.json");
  await mkdir("dist/.openai", { recursive: true });
  await writeFile("dist/.openai/hosting.json", hosting);
} catch (error) {
  if (error?.code !== "ENOENT") throw error;
}

const mb = Buffer.byteLength(bundle) / 1024 / 1024;
console.log(`dist/server/index.js ${mb.toFixed(2)} MB · ${photoPaths.size} 张菜图${photoBase ? "走 " + photoBase : "内嵌"}`);
if (mb > 9.5) throw new Error("Worker 包超过 9.5 MB，请设置 PHOTO_BASE_URL 把菜图移到外部存储");
