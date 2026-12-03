import { FEEDBACK_TAGS } from "./taste.js";

const RATING_CAPTIONS = {
  5: "5 分 · 惊艳必刷！列入个人红榜",
  4: "4 分 · 挺满意，还会再去",
  3: "3 分 · 中规中矩，不功不过",
  2: "2 分 · 略踩雷，不太推荐",
  1: "1 分 · 拔草避雷，下次绕道"
};

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// 只展示有来源的评分（目前是 Google Maps 快照），没有来源的店不显示星级。
function renderRatingBadge(r) {
  if (!Number.isFinite(r.rating) || !r.ratingSource) return "";
  const count = Number.isInteger(r.googleReviewCount)
    ? (r.googleReviewCount >= 1000 ? (r.googleReviewCount / 1000).toFixed(1).replace(/\.0$/, "") + "k" : String(r.googleReviewCount))
    : "";
  const title = `${r.ratingSource} 评分${count ? `，${r.googleReviewCount} 条评价` : ""}${r.ratingCheckedAt ? `（${r.ratingCheckedAt} 核对）` : ""}`;
  return `<div class="rating-badge" title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}">G ⭐ ${r.rating.toFixed(1)}${count ? `<small> · ${count}</small>` : ""}</div>`;
}

function externalLink(label, url, className = "ext-link") {
  let href;
  try { href = new URL(url); } catch (_) { return ""; }
  if (href.protocol !== "https:") return "";
  return `<a class="${className}" href="${escapeHtml(href.href)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
}

function mainPriceRange(restaurant) {
  if (!restaurant?.menuEvidence) return null;
  const prices = (restaurant.signatureDishes || []).filter((dish) => dish.main && Number.isFinite(dish.price))
    .map((dish) => dish.price);
  return prices.length ? { low: Math.min(...prices), high: Math.max(...prices) } : null;
}

function pounds(value) {
  return "£" + value.toFixed(2);
}

function formatRange(range, multiplier = 1) {
  if (!range) return "待核";
  const low = pounds(range.low * multiplier);
  return range.low === range.high ? low : `${low}–${pounds(range.high * multiplier)}`;
}

function compactPrice(restaurant) {
  const range = mainPriceRange(restaurant);
  return range ? `${restaurant.menuEvidence.scope ? "早午餐" : "主菜"} ${formatRange(range)}` : "菜单价待核";
}

// 根据房间全员硬性忌口 + 房间筛选条件过滤候选池

export { compactPrice, escapeHtml, externalLink, mainPriceRange, renderRatingBadge };

export function renderRestaurantCard(r, { extraFooterHtml = "", prioritizePhoto = false, personalMemory = "", voteState } = {}) {
  if (!r) {
    return `<div class="rest-card jpg-window is-missing">
      <div class="jpg-window-bar"><span class="jpg-window-name"><span class="win-dots"><i></i><i></i><i></i></span>MISSING.JPG</span></div>
      <div class="jpg-card-body"><div class="rest-header"><div><h3 class="rest-name-zh">餐厅资料暂缺</h3>
      <p class="rest-name-en">这家店不在当前餐厅库里，可能已下架或只存在于房主的浏览器。</p></div></div>
      ${extraFooterHtml}</div>
    </div>`;
  }

  const theme = window.EatMascot.cardTheme(r);
  const jpgName = window.EatMascot.jpgTitle(r);
  const cleanText = window.EatMascot.cleanCopy;

  const seatLabel = {
    easy: "👥 大桌友好",
    medium: "🪑 可能拼桌",
    hard: "⚠️ 窄位吧台"
  }[r.seatGroup5to6] || "🪑 常规座位";

  const queueLabel = {
    low: "⚡ 基本免排",
    medium: "⏳ 小排10m",
    high: "🔥 排队王"
  }[r.queueLevel] || "⏳ 视饭点而定";

  const mains = mainPriceRange(r);
  const payLabel = `${r.cashOnly ? "💴 只收现金" : "💳 可刷卡"}${mains ? ` · ${formatRange(mains)}` : ""}`;
  const evidence = r.menuEvidence;
  const surcharge = evidence?.service;
  const menuDishes = r.signatureDishes || [];
  const dishesHtml = [...menuDishes.filter((dish) => dish.photo?.url),
    ...menuDishes.filter((dish) => !dish.photo?.url)].map((dish, index) => `
    <div class="dish-card ${dish.photo?.url ? "has-photo" : ""}" style="background:${theme.dishBg};">
      ${dish.photo?.url ? `<figure class="dish-photo">
        <img class="dish-img" src="${escapeHtml(dish.photo.url)}" alt="${escapeHtml(dish.name)}"
          loading="${prioritizePhoto && index === 0 ? "eager" : "lazy"}"
          ${prioritizePhoto && index === 0 ? 'fetchpriority="high"' : ""} decoding="async" draggable="false">
        ${dish.photo.source ? `<figcaption>${externalLink("菜图出处 ↗", dish.photo.source, "photo-source")}</figcaption>` : ""}
      </figure>` : ""}
      <div class="dish-info">
        <div class="dish-title">${escapeHtml(dish.name)}</div>
        ${dish.photo?.note || dish.availabilityNote ? `<small>${escapeHtml([dish.photo?.note, dish.availabilityNote].filter(Boolean).join(" · "))}</small>` : ""}
        ${Number.isFinite(dish.price) ? `<div class="dish-price">${pounds(dish.price)}${dish.priceUnit === "per_person" ? " / 人" : ""}</div>` : ""}
      </div>
    </div>`).join("");

  const stateCls = voteState === "pass" ? "vote-pass" : voteState === "like" ? "vote-like" : voteState === "meh" ? "vote-meh" : "";
  const locLine = [cleanText(r.address || r.area), cleanText(r.transportText)].filter(Boolean).join(" · ");

  return `
    <div class="jpg-card-stack">
      <div class="rest-card jpg-window ${stateCls}" style="--card-bar:${theme.bar};--card-tint:${theme.bg};">
        <div class="jpg-window-bar">
          <span class="jpg-window-name"><span class="win-dots"><i></i><i></i><i></i></span><span class="jpg-window-text" title="${escapeHtml(jpgName)}">${escapeHtml(jpgName)}</span></span>
          ${renderRatingBadge(r)}
        </div>
        <div class="jpg-card-body">
          <div class="rest-header">
            <div>
              <h3 class="rest-name-zh">${escapeHtml(r.nameZh || r.name)}</h3>
              <p class="rest-name-en">${escapeHtml(r.name)} · ${escapeHtml(r.cuisineLabel || "")}</p>
            </div>
          </div>
          ${personalMemory}
          ${r.unavailable ? `<p class="availability-note">${escapeHtml(r.statusNote || "这家店已暂停推荐。")}</p>` : ""}

          <div class="meta-badges">
            <span class="badge loc">📍 ${escapeHtml(locLine)}</span>
          </div>

          <div class="logistics-strip" aria-label="排队、座位与付款信息">
            <div class="logistics-cell"><small>排队</small><strong>${queueLabel}</strong></div>
            <div class="logistics-cell"><small>5–6 人桌</small><strong>${seatLabel}</strong></div>
            <div class="logistics-cell"><small>付款 · 主菜</small><strong>${escapeHtml(payLabel)}</strong></div>
          </div>

          ${evidence && (mains || surcharge) ? `<div class="price-strip">
            <div><div class="price-cell-label">${evidence.scope ? escapeHtml(evidence.scope) : evidence.manual ? "手填主菜参考" : "已核主菜样本"}</div><div class="price-cell-val">${formatRange(mains)}</div></div>
            <div><div class="price-cell-label">服务费</div><div class="price-cell-val">${surcharge ? escapeHtml(surcharge.label) : "待核"}</div></div>
            <div><div class="price-cell-label">主菜含费参考</div><div class="price-cell-val highlight">${mains && Number.isFinite(surcharge?.pct)
              ? formatRange(mains, 1 + surcharge.pct / 100) : "按账单"}</div></div>
          </div>` : '<p class="menu-note">门店价格待核 · 可查看菜单</p>'}

          ${dishesHtml ? `<section class="menu-section">
            <div class="menu-section-header"><h4>招牌菜与价格</h4>
              ${evidence ? (evidence.source ? externalLink(`菜单来源 · ${escapeHtml(evidence.checked)}`, evidence.source, "menu-source")
                : `<span class="menu-source">${escapeHtml(evidence.checked)}</span>`) : ""}</div>
            <div class="dishes-scroll">${dishesHtml}</div>
          </section>` : ""}

          ${(r.pros || r.cons || r.summary) ? `<div class="reviews-box">
            ${r.pros ? `<p class="rev-line"><span class="rev-tag pro">👍 优点</span>${escapeHtml(cleanText(r.pros))}</p>` : ""}
            ${r.cons ? `<p class="rev-line"><span class="rev-tag con">🤏 槽点</span>${escapeHtml(cleanText(r.cons))}</p>` : ""}
            ${r.summary ? `<p class="rev-summary"><span class="rev-tag sum">💬 综合评价</span>${escapeHtml(cleanText(r.summary))}</p>` : ""}
          </div>` : ""}

          <div class="ext-links">
            ${externalLink("Google 地图", r.links?.googleMaps)}
            ${externalLink("官网 / 菜单", r.links?.menu)}
            ${externalLink("搜菜单和评价", r.links?.reviews || r.links?.baimi)}
            ${externalLink(r.hasReviewNote ? "小红书食评" : "搜小红书", r.links?.xiaohongshu)}
            <button type="button" class="plain-action copy-place" data-action="copy-place"
              data-text="${escapeHtml([r.name, cleanText(r.area), "London"].filter(Boolean).join(" "))}">复制店名</button>
          </div>

          ${extraFooterHtml}
        </div>
      </div>
    </div>
  `;
}

export function renderSheet(title, body, close = "close-modal") {
  return `<div class="modal-backdrop" data-action="${close === "close-modal" ? "backdrop-close" : ""}">
    <section class="modal-sheet meal-sheet" role="dialog" aria-modal="true" aria-labelledby="meal-title">
      <div class="window-bar"><h3 id="meal-title">${title}</h3>
        <button class="window-close" aria-label="关闭${title}" data-action="${close}">×</button>
      </div>
      <div class="window-body">${body}</div>
    </section>
  </div>`;
}

export function reviewRatingCaption(rating) {
  return RATING_CAPTIONS[rating] || "点击星星打分 (1–5★)";
}

export function renderMealReview(visit, restaurant) {
  const sigDishes = (restaurant?.signatureDishes || []).map((d) => d.name).filter(Boolean);
  const feedbackTags = FEEDBACK_TAGS;
  const currentPref = visit.preference || "normal";
  return renderSheet("记录餐后反馈", `
    <p class="meal-title">${escapeHtml(restaurant?.nameZh || restaurant?.name || "这次饭局")}</p>
    <p class="meal-subtitle">${restaurant ? `${escapeHtml(restaurant.area)} · ${escapeHtml(restaurant.cuisineLabel || "")}` : "记录真实用餐感受，下次推荐更准"}</p>
    <form class="meal-form" id="meal-review-form">
      <div class="meal-field-group">
        <div class="meal-field-label"><span>整体打分</span><small>必选</small></div>
        <div class="star-picker" role="radiogroup" aria-label="1至5星评分">
          <div class="star-buttons">
            ${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="star-btn ${n <= (visit.rating || 0) ? "lit" : ""}"
              data-action="set-review-rating" data-rating="${n}" role="radio" aria-checked="${visit.rating === n}" tabindex="${(visit.rating || 1) === n ? 0 : -1}"
              aria-label="${n}星">★</button>`).join("")}
          </div>
          <span class="star-caption">${escapeHtml(reviewRatingCaption(visit.rating))}</span>
        </div>
      </div>

      ${sigDishes.length ? `<div class="meal-field-group">
        <div class="meal-field-label"><span>店内招牌菜打卡</span><small>点选必点或避雷</small></div>
        <div class="dish-feedback-list">
          ${sigDishes.map((dishName) => {
            const isGood = (visit.likedDishes || []).includes(dishName);
            const isBad = (visit.dislikedDishes || []).includes(dishName);
            return `<div class="dish-feedback-row">
              <span class="dish-feedback-name">${escapeHtml(dishName)}</span>
              <div class="dish-feedback-actions">
                <button type="button" class="dish-toggle good ${isGood ? "active" : ""}"
                  data-action="toggle-review-dish" data-kind="good" data-dish="${escapeHtml(dishName)}" aria-pressed="${isGood}">👍 必点</button>
                <button type="button" class="dish-toggle bad ${isBad ? "active" : ""}"
                  data-action="toggle-review-dish" data-kind="bad" data-dish="${escapeHtml(dishName)}" aria-pressed="${isBad}">💣 踩雷</button>
              </div>
            </div>`;
          }).join("")}
        </div>
      </div>` : ""}

      <div class="btn-row">
        <div class="meal-field-group">
          <label class="meal-field-label" for="meal-dish"><span>其他菜品</span><small>选填</small></label>
          <input class="input-box" name="dish" id="meal-dish" maxlength="100" value="${escapeHtml(visit.dish)}" placeholder="补充好吃的菜名">
        </div>
        <div class="meal-field-group" style="max-width:155px;">
          <label class="meal-field-label" for="meal-spend"><span>实付人均 £</span><small>选填</small></label>
          <input class="input-box" name="spend" id="meal-spend" type="number" min="1" max="300" step="0.5"
            value="${escapeHtml(visit.spend ?? "")}" placeholder="如 16.5">
        </div>
      </div>

      <div class="meal-field-group">
        <div class="meal-field-label"><span>用餐体验标签</span><small>可多选，微调口味模型</small></div>
        <div class="chip-group">
          ${feedbackTags.map((tag) => `<button type="button" class="chip ${(visit.tags || []).includes(tag.id) ? "active" : ""}"
            data-action="toggle-review-tag" data-tag="${tag.id}" aria-pressed="${(visit.tags || []).includes(tag.id)}">${escapeHtml(tag.label)}</button>`).join("")}
        </div>
      </div>

      <div class="meal-field-group">
        <div class="meal-field-label"><span>下次选店倾向</span><small>影响个人推荐排序</small></div>
        <div class="pref-segmented" role="group" aria-label="下次选店倾向">
          <button type="button" class="pref-btn ${currentPref === "normal" ? "active" : ""}" data-action="set-review-pref" data-pref="normal" aria-pressed="${currentPref === "normal"}">✨ 正常推荐</button>
          <button type="button" class="pref-btn ${currentPref === "boost" ? "active" : ""}" data-action="set-review-pref" data-pref="boost" aria-pressed="${currentPref === "boost"}">❤️ 偏爱加权</button>
          <button type="button" class="pref-btn ${currentPref === "avoid" ? "active" : ""}" data-action="set-review-pref" data-pref="avoid" aria-pressed="${currentPref === "avoid"}">🚫 个人避雷</button>
        </div>
      </div>

      <div class="meal-field-group">
        <label class="meal-field-label" for="meal-note"><span>私密备忘录</span><small>仅保存在本机浏览器</small></label>
        <textarea class="input-box" name="note" id="meal-note" maxlength="400" rows="3" placeholder="记录口味细节、拼桌体验或下次点单提醒…">${escapeHtml(visit.note)}</textarea>
      </div>

      <div class="btn-row">
        ${visit.isExisting ? `<button class="btn btn-danger-soft" type="button" style="flex:0 0 auto;width:auto;"
          data-action="delete-meal-review" data-key="${escapeHtml(visit.key)}">删除记录</button>` : ""}
        <button class="btn btn-primary" type="submit">保存餐后反馈</button>
      </div>
    </form>`, "cancel-meal-review");
}
