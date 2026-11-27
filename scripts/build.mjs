import { mkdir, readFile, writeFile } from "node:fs/promises";

const assetFiles = {
  "/": ["text/html", "index.html"],
  "/css/styles.css": ["text/css", "css/styles.css"],
  "/js/sync.js": ["text/javascript", "js/sync.js"],
  "/js/taste.js": ["text/javascript", "js/taste.js"],
  "/js/app.js": ["text/javascript", "js/app.js"],
  "/data/restaurants.json": ["application/json", "data/restaurants.json"]
};

const assets = Object.fromEntries(await Promise.all(Object.entries(assetFiles).map(async ([route, [type, path]]) => {
  const source = await readFile(path, "utf8");
  const body = route === "/" ? source.replace("</head>", '  <meta name="room-api" content="/api/rooms">\n</head>') : source;
  return [route, [type + "; charset=utf-8", body]];
})));
assets["/index.html"] = assets["/"];

const worker = await readFile("worker/index.mjs", "utf8");
await mkdir("dist/server", { recursive: true });
await mkdir("dist/.openai", { recursive: true });
await writeFile("dist/server/index.js", "const assets = " + JSON.stringify(assets) + ";\n" + worker);
await writeFile("dist/.openai/hosting.json", await readFile(".openai/hosting.json"));
