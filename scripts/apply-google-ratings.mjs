#!/usr/bin/env node
// 把 data/google-ratings.json（Google Maps 评分快照）合并进 data/restaurants.json。
// 用法：node scripts/apply-google-ratings.mjs
// - rating 只来自 Google Maps；查不到的店删除 rating，前端不再显示星级。
// - Google 标为永久/暂时关闭的店自动设为 unavailable，并写入 statusNote。
import { readFile, writeFile } from "node:fs/promises";

const snapshot = JSON.parse(await readFile("data/google-ratings.json", "utf8"));
const list = JSON.parse(await readFile("data/restaurants.json", "utf8"));
const CLOSED_NOTE = {
  permanently_closed: "Google Maps 显示该店已永久关闭。",
  temporarily_closed: "Google Maps 显示该店暂时关闭。"
};

let rated = 0;
let closed = 0;
for (const restaurant of list) {
  const place = snapshot.places[restaurant.id];
  delete restaurant.rating;
  delete restaurant.googleRating;
  delete restaurant.googleReviewCount;
  delete restaurant.ratingSource;
  delete restaurant.ratingCheckedAt;
  if (!place) continue;
  if (Number.isFinite(place.rating)) {
    restaurant.rating = place.rating;
    restaurant.ratingSource = snapshot.source;
    restaurant.ratingCheckedAt = snapshot.checkedAt;
    if (Number.isInteger(place.reviewCount)) restaurant.googleReviewCount = place.reviewCount;
    rated += 1;
  }
  if (CLOSED_NOTE[place.status] && !restaurant.unavailable) {
    restaurant.unavailable = true;
    restaurant.statusNote = CLOSED_NOTE[place.status];
    closed += 1;
  }
}

await writeFile("data/restaurants.json", JSON.stringify(list, null, 2) + "\n", "utf8");
console.log(`已写入 ${rated} 家 Google 评分，新标记 ${closed} 家关闭门店。`);
