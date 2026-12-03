// ============================================================
// 今天吃啥 · 饭局盲投拍板器 - 主交互逻辑
// 新粗野主义 + Y2K 弹窗便利贴三屏改版
// ============================================================

(function () {
  const PROFILE_KEY = "ucl_eat_user_profile_v1";
  const CUSTOM_RESTS_KEY = "ucl_eat_custom_restaurants_v1";
  const BALLOT_KEY = "ucl_eat_ballot_";
  const QUICK_HISTORY_KEY = "ucl_eat_quick_history_v1";
  const VISITS_KEY = "ucl_eat_meals_v1";
  const WINNER_STREAK_KEY = "ucl_eat_winner_streak_v1";
  const REACTIONS_PREFIX = "ucl_eat_reactions_";
  const STICKER_OPTIONS = ["OK", "WOW", "冲！", "再议…"];
  const VOTE_CHOICES = new Set(["like", "pass", "meh"]);
  const SECOND_ROUND = "second_screening";
  const BALLOT_STAGES = new Set(["voting", "screening", SECOND_ROUND]);

  const AVATARS = ["🦊", "🐼", "🐱", "🐶", "🐰", "🐨", "🐯", "🐸", "🦉", "🐧"];

  const DIETARY_OPTIONS = [
    { id: "no_spicy", label: "🌶️ 不吃辣", check: (d) => d.hasNonSpicy === true },
    { id: "no_seafood", label: "🦐 海鲜过敏", check: (d) => d.hasSeafoodFree === true },
    { id: "no_beef", label: "🐄 不吃牛肉", check: (d) => d.hasBeefFree === true },
    { id: "halal_no_pork", label: "🕌 清真 / 不吃猪肉", check: (d) => d.halalOrPorkFree === true },
    { id: "vegetarian", label: "🥗 素食友好", check: (d) => d.vegetarianFriendly === true }
  ];

  const ZONE_OPTIONS = [
    { id: "ucl_walk", label: "学校步行圈" },
    { id: "chinatown_soho", label: "唐人街 / Soho" },
    { id: "kings_cross", label: "King's Cross" }
  ];

  const CUISINE_OPTIONS = [
    { id: "noodles", label: "🍜 粉面" },
    { id: "chinese_stirfry", label: "🥢 中式炒菜/烧腊/点心" },
    { id: "japanese", label: "🍣 日料" },
    { id: "korean", label: "🥘 韩餐" },
    { id: "southeast_asian", label: "🥥 东南亚/咖喱" },
    { id: "south_asian", label: "南亚料理" },
    { id: "mediterranean", label: "地中海与中东料理" },
    { id: "latin", label: "拉丁美洲料理" },
    { id: "african", label: "非洲料理" },
    { id: "western", label: "🍕 欧美料理" }
  ];

  const state = {
    restaurants: [],
    baseRestaurants: [],
    profile: loadProfile(),
    room: null,
    screen: "home", // 'home' | 'room'
    voteViewMode: "swipe",
    swipeIndex: 0,
    swipeHistory: [],
    mehPresses: 0,
    draftVotes: {}, // { [restId]: 'like' | 'pass' }
    editingVotesAfterSubmit: false,
    savingBallot: false,
    joiningRoom: false,
    showAdvanced: false,
    profileNameDraft: "",
    profileAvatarDraft: "",
    profileDietaryDraft: [],
    profileShareTasteDraft: false,
    seedDraft: [],
    wallReturn: null,
    swipeMotion: null,
    cancelSwipe: null,
    activeModal: null,
    mealsFilter: "all",
    reviewDraft: null,
    reviewReturn: null,
    detailId: null,
    toast: null,
    resultMotion: false,
    shortlist: null,
    draw: null,
    drawFrame: 0,
    drawCheckTimer: 0,
    depositMotions: [],
    boxHandoff: null,
    caseMuted: true,
    customDealMode: false,
    mascot: { face: "bean", say: "", taps: 0, spin: false, fortune: null, timer: 0 },
    qianxiangToast: "",
    qianxiangToastTimer: 0,
    skipStreak: 0,
    drawDurationMs: 5000,
    showDrawTweaks: false,
    forceGoldTicket: false,
    floatingSticker: null,
    reactionSaving: false,
    createForm: {
      zones: ["ucl_walk"], // 默认勾选学校步行圈，用户可自由改
      maxBudget: 0,        // 0 = 不限
      mode: "quick",
      dealCount: 3,
      recentPolicy: "fresh",
      tasteMode: "balanced",
      excludedCuisines: [],
      wantHotSoup: false,
      avoidCashOnly: false,
      needLargeTable: false,
      noHeavyQueue: false
    }
  };

  const sync = new window.RoomSyncEngine(state.profile.uid);

  function loadProfile() {
    try {
      const raw = localStorage.getItem(PROFILE_KEY);
      if (raw) return JSON.parse(raw);
    } catch (_) {}
    const randAvatar = AVATARS[Math.floor(Math.random() * AVATARS.length)];
    const randSuffix = Math.floor(100 + Math.random() * 900);
    const initial = {
      uid: "u_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6),
      name: "同学" + randSuffix,
      avatar: randAvatar,
      dietary: [],
      initialized: false
    };
    localStorage.setItem(PROFILE_KEY, JSON.stringify(initial));
    return initial;
  }

  function saveProfile(nextProfile) {
    state.profile = { ...state.profile, ...nextProfile, initialized: true };
    localStorage.setItem(PROFILE_KEY, JSON.stringify(state.profile));
  }

  function roomParticipant() {
    const { uid, name, avatar, dietary, shareTaste } = state.profile;
    const taste = shareTaste ? personalTaste() : {};
    return { uid, name, avatar, dietary, taste };
  }

  // 底部有操作条时，提示条浮在操作条上方，不盖住按钮。
  function placeToastSlot() {
    const slot = document.querySelector(".toast-slot");
    if (!slot) return null;
    const bar = [...document.querySelectorAll("#main-view .shortlist-actions, #main-view .ballot-dock")]
      .map((node) => node.getBoundingClientRect())
      .find((rect) => rect.height && rect.top < innerHeight && rect.bottom > innerHeight - 220);
    slot.style.bottom = bar ? `${Math.round(innerHeight - bar.top + 12)}px` : "";
    return slot;
  }

  function showToast(msg) {
    state.toast?.remove();
    const el = document.createElement("div");
    el.className = "toast";
    el.innerHTML = `<span class="toast-box" aria-hidden="true"></span><span class="toast-text"></span>`;
    el.querySelector(".toast-text").textContent = msg;
    state.toast = el;
    placeToastSlot()?.append(el);
    setTimeout(() => {
      if (state.toast !== el) return;
      el.classList.add("is-leaving");
      setTimeout(() => {
        if (state.toast !== el) return;
        state.toast = null;
        el.remove();
      }, 190);
    }, 2600);
  }

  function readVisits() {
    try {
      const visits = JSON.parse(localStorage.getItem(VISITS_KEY + state.profile.uid));
      return Array.isArray(visits) ? visits : [];
    } catch (_) { return []; }
  }

  function writeVisits(visits) {
    localStorage.setItem(VISITS_KEY + state.profile.uid, JSON.stringify(visits.slice(0, 200)));
  }

  function allKnownRestaurants() {
    const merged = new Map(state.baseRestaurants.map((r) => [r.id, r]));
    state.restaurants.forEach((r) => merged.set(r.id, r));
    return [...merged.values()];
  }

  function findCatalogRestaurant(id) {
    return state.restaurants.find((r) => r.id === id) || state.baseRestaurants.find((r) => r.id === id);
  }

  function personalTaste() {
    return window.EatTaste.learnTaste(readVisits(), allKnownRestaurants(), state.profile.seedCategories || []);
  }

  function visitSummary() {
    return window.EatTaste.summarizeVisits(readVisits(), allKnownRestaurants());
  }

  const RATING_CAPTIONS = {
    5: "5 分 · 惊艳必刷！列入个人红榜",
    4: "4 分 · 挺满意，还会再去",
    3: "3 分 · 中规中矩，不功不过",
    2: "2 分 · 略踩雷，不太推荐",
    1: "1 分 · 拔草避雷，下次绕道"
  };

  function renderPersonalMemory(r) {
    if (!r) return "";
    const summary = visitSummary().byRestaurant.get(r.id);
    if (!summary) return "";
    const tone = summary.preference === "avoid" || summary.avgRating <= 2 ? "tone-bad"
      : summary.preference === "boost" || summary.avgRating >= 4 ? "tone-good" : "";
    const prefLabel = summary.preference === "boost" ? "❤️ 偏爱" : summary.preference === "avoid" ? "🚫 个人避雷" : "";
    const liked = [...summary.likedDishes].slice(0, 3);
    const disliked = [...summary.dislikedDishes].slice(0, 2);
    const tagMap = new Map((window.EatTaste.FEEDBACK_TAGS || []).map((t) => [t.id, t.label]));
    const tagLabels = [...summary.tags].map((id) => tagMap.get(id)).filter(Boolean).slice(0, 2);
    const details = [
      liked.length ? `👍 必点：${liked.join("、")}` : "",
      disliked.length ? `💣 避雷：${disliked.join("、")}` : "",
      tagLabels.join(" · "),
      summary.latest.note ? `「${summary.latest.note.slice(0, 36)}${summary.latest.note.length > 36 ? "…" : ""}」` : ""
    ].filter(Boolean).join(" · ");

    return `<div class="my-memory-strip ${tone}">
      <div class="my-memory-head">
        <div class="my-memory-meta">
          <span>📝 我的记录 · ★ ${summary.avgRating}</span>
          ${summary.count > 1 ? `<span class="my-memory-pill">吃过 ${summary.count} 次</span>` : ""}
          ${prefLabel ? `<span class="my-memory-pill">${prefLabel}</span>` : ""}
          ${summary.latest.spend ? `<span class="my-memory-pill">实付 £${summary.latest.spend}</span>` : ""}
        </div>
        <button type="button" class="plain-action" style="margin:0;padding:0;font-size:12px;"
          data-action="open-meal-review" data-id="${escapeHtml(r.id)}" data-key="${escapeHtml(summary.latest.key)}">改评价</button>
      </div>
      ${details ? `<div class="my-memory-detail">${escapeHtml(details)}</div>` : ""}
    </div>`;
  }

  // 自己的画像带样本量（用于 Thompson 抽样的不确定性），同桌只用他们分享的分数。
  function roomTastes(room) {
    const own = window.EatTaste.ownProfile(readVisits(), allKnownRestaurants(), state.profile.seedCategories || []);
    const others = Object.values(room.participants || {})
      .filter((member) => member.uid !== state.profile.uid)
      .map((member) => window.EatTaste.sharedProfile(member.taste || {}));
    return [own, ...others].filter((profile) => Object.values(profile).some((stat) => stat.mean));
  }

  function tasteModeOf(filters) {
    return window.EatTaste.TASTE_MODES[filters?.tasteMode] || window.EatTaste.TASTE_MODES.balanced;
  }

  // 照片墙：每个菜品类别挑一张有图的菜做封面，按"有图优先、店数多优先"排序。
  function tasteWallTiles() {
    const labels = window.EatTaste.DISH_CATEGORIES;
    const groups = new Map();
    for (const restaurant of roomRestaurants()) {
      if (restaurant.unavailable) continue;
      for (const dish of restaurant.signatureDishes || []) {
        if (!labels[dish.category]) continue;
        const group = groups.get(dish.category) || { id: dish.category, count: 0, photo: null, example: "" };
        group.count += 1;
        if (dish.photo?.url && (!group.photo || (dish.main && !group.main))) {
          group.photo = dish.photo.url;
          group.main = Boolean(dish.main);
          group.example = restaurant.nameZh || restaurant.name;
        }
        groups.set(dish.category, group);
      }
    }
    return [...groups.values()]
      .sort((a, b) => Number(Boolean(b.photo)) - Number(Boolean(a.photo)) || b.count - a.count)
      .slice(0, 30);
  }

  function updateSeedControls() {
    const count = state.seedDraft.length;
    document.querySelectorAll("[data-seed-count]").forEach((element) => {
      element.textContent = count ? `已选 ${count} 类` : "至少选 1 类";
    });
  }

  function syncMascotDom() {
    document.querySelectorAll("[data-mascot-live]").forEach((host) => {
      const svg = host.querySelector(".mascot-svg");
      if (svg) {
        const oldFace = svg.querySelector(".m-face");
        if (oldFace) oldFace.outerHTML = window.EatMascot.faceMarkup(state.mascot.face);
      }
      let bubble = host.querySelector(".mascot-bubble");
      if (state.mascot.say) {
        if (!bubble) {
          bubble = document.createElement("span");
          bubble.className = "mascot-bubble";
          host.append(bubble);
        }
        bubble.textContent = state.mascot.say;
      } else if (bubble) {
        bubble.remove();
      }
    });
  }

  function triggerMascotExpr(face, say = "", ms = 1200) {
    clearTimeout(state.mascot.timer);
    state.mascot.face = face || "bean";
    state.mascot.say = say || "";
    syncMascotDom();
    if (ms > 0) {
      state.mascot.timer = setTimeout(() => {
        state.mascot.face = "bean";
        state.mascot.say = "";
        syncMascotDom();
      }, ms);
    }
  }

  function triggerQianxiangToast(text = "咕嘟～吃进去了", ms = 1600) {
    clearTimeout(state.qianxiangToastTimer);
    state.qianxiangToast = text;
    state.qianxiangToastTimer = setTimeout(() => {
      state.qianxiangToast = "";
      document.querySelectorAll(".qianxiang-toast").forEach((el) => el.remove());
    }, ms);
  }

  function pokeHomeMascot() {
    state.mascot.taps = (state.mascot.taps || 0) + 1;
    if (state.mascot.taps >= 5) {
      state.mascot.taps = 0;
      state.mascot.spin = true;
      triggerMascotExpr("star", "出签啦！", 2000);
      render();
      const delay = reducedMotion() ? 0 : 650;
      setTimeout(() => {
        state.mascot.spin = false;
        const list = window.EatMascot.FORTUNES;
        state.mascot.fortune = list[Math.floor(Math.random() * list.length)];
        render();
      }, delay);
      return;
    }
    if (state.mascot.taps === 1) {
      triggerMascotExpr("wink", "嘿！", 1000);
    } else {
      triggerMascotExpr(state.mascot.taps >= 4 ? "star" : "wow", `再戳 ${5 - state.mascot.taps} 下！`, 1400);
    }
    const hint = document.querySelector("[data-mascot-tap-hint]");
    if (hint) hint.textContent = state.mascot.taps >= 2 ? `再戳 ${5 - state.mascot.taps} 下` : "";
  }

  function readWinnerStreak() {
    try {
      const raw = JSON.parse(localStorage.getItem(WINNER_STREAK_KEY) || "[]");
      return Array.isArray(raw) ? raw : [];
    } catch (_) {
      return [];
    }
  }

  function recordWinnerStreak(room) {
    const id = room?.result?.winnerId;
    const key = room ? `${room.room_code}/${room.round}` : "";
    if (!id || !key) return;
    const prev = readWinnerStreak();
    if (prev.some((entry) => entry.key === key)) return;
    const next = [{ key, id }, ...prev].slice(0, 12);
    try { localStorage.setItem(WINNER_STREAK_KEY, JSON.stringify(next)); } catch (_) {}
  }

  function isDestinyThreeInRow(winnerId) {
    if (!winnerId) return false;
    const streak = readWinnerStreak();
    return streak.length >= 3 && streak[0].id === winnerId && streak[1].id === winnerId && streak[2].id === winnerId;
  }

  function isGoldTicketResult(result) {
    if (state.forceGoldTicket) return true;
    const ticket = result?.draw?.ticket;
    return Number.isInteger(ticket) && Math.abs(ticket) % 50 === 0;
  }

  function reactionStorageKey(room) {
    return `${REACTIONS_PREFIX}${room.room_code}_${room.round}`;
  }

  function readRoomReactions(room) {
    if (!room) return [];
    if (sync.isCloudMode()) {
      return Object.entries(room.result?.reactions || {}).flatMap(([uid, sticker]) => {
        const member = room.participants?.[uid];
        return member ? [{ ...member, uid, sticker }] : [];
      });
    }
    try {
      const parsed = JSON.parse(localStorage.getItem(reactionStorageKey(room)) || "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  async function sendRoomReaction(room, sticker) {
    if (!room || !STICKER_OPTIONS.includes(sticker) || state.reactionSaving) return;
    if (sync.isCloudMode()) {
      state.reactionSaving = true;
      try {
        const updated = await sync.applyCloudAction("react", room.room_code, { round: room.round, sticker });
        if (state.room?.room_code !== room.room_code || state.room.round !== room.round) return;
        showReactionSticker(sticker);
        handleIncomingRoomState(updated);
      } catch (error) {
        showToast(error.message);
      } finally {
        state.reactionSaving = false;
      }
      return;
    }
    const list = readRoomReactions(room).filter((item) => item.uid !== state.profile.uid);
    list.push({ uid: state.profile.uid, name: state.profile.name, avatar: state.profile.avatar, sticker, ts: Date.now() });
    const bots = Object.values(room.participants || {}).filter((m) => String(m.uid).startsWith("bot_"));
    bots.slice(0, 2).forEach((bot, idx) => {
      if (!list.some((item) => item.uid === bot.uid)) {
        const reply = sticker === "再议…" ? "再议…" : ["WOW", "冲！", "OK"][idx % 3];
        list.push({ uid: bot.uid, name: bot.name.replace("(模拟)", ""), avatar: bot.avatar, sticker: reply, ts: Date.now() + idx + 1 });
      }
    });
    try { localStorage.setItem(reactionStorageKey(room), JSON.stringify(list)); } catch (_) {}
    showReactionSticker(sticker);
    render();
  }

  function showReactionSticker(sticker) {
    const faceMap = { "OK": "wink", "WOW": "star", "冲！": "happy", "再议…": "nervous" };
    triggerMascotExpr(faceMap[sticker] || "happy", sticker, 1300);
    state.floatingSticker = { sticker, id: Date.now() };
  }

  function zoneCountFor(zoneId) {
    return roomRestaurants().filter((r) => !r.unavailable && r.zone === zoneId).length;
  }

  function rememberResult(room) {
    const id = room.result?.winnerId;
    const key = room.room_code + "/" + room.round;
    if (!id || room.status !== "revealed") return;
    recordWinnerStreak(room);
    const previous = readVisits();
    if (previous.some((visit) => visit.key === key)) return;
    try { writeVisits([{ key, id, date: room.updated_at || new Date().toISOString() }, ...previous]); } catch (_) {}
  }

  function currentRoomVisit(room) {
    const key = room.room_code + "/" + room.round;
    return readVisits().find((visit) => visit.key === key)
      || { key, id: room.result?.winnerId, date: new Date().toISOString() };
  }

  function openMealReview(id, key) {
    const previous = key ? readVisits().find((visit) => visit.key === key) : null;
    const roomVisit = key && state.room?.status === "revealed" ? currentRoomVisit(state.room) : null;
    const base = previous || (roomVisit?.id === id ? roomVisit : null) || {
      key: "visit/" + crypto.randomUUID(),
      id,
      date: new Date().toISOString()
    };
    state.reviewDraft = {
      ...base,
      rating: Number.isInteger(base.rating) ? base.rating : 0,
      dish: base.dish || "",
      spend: base.spend ?? "",
      note: base.note || "",
      preference: base.preference || "normal",
      likedDishes: Array.isArray(base.likedDishes) ? [...base.likedDishes] : [],
      dislikedDishes: Array.isArray(base.dislikedDishes) ? [...base.dislikedDishes] : [],
      tags: Array.isArray(base.tags) ? [...base.tags] : [],
      isExisting: Boolean(previous?.rating)
    };
    state.reviewReturn = state.activeModal === "meal-review" ? state.reviewReturn : state.activeModal;
    state.activeModal = "meal-review";
    render();
    document.querySelector(".star-btn")?.focus({ preventScroll: true });
  }

  async function saveMealReview() {
    const draft = state.reviewDraft;
    const form = document.getElementById("meal-review-form");
    if (!draft || !form) return;
    const rating = Number(draft.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      showToast("请先点选 1–5 颗星打分");
      return;
    }
    const spendRaw = Number(form.elements.spend?.value);
    const spend = Number.isFinite(spendRaw) && spendRaw > 0 ? Number(spendRaw.toFixed(1)) : undefined;
    const { isExisting, ...cleanDraft } = draft;
    const saved = {
      ...cleanDraft,
      rating,
      dish: form.elements.dish.value.trim(),
      ...(spend !== undefined ? { spend } : { spend: undefined }),
      note: form.elements.note.value.trim(),
      preference: draft.preference || "normal",
      likedDishes: draft.likedDishes || [],
      dislikedDishes: draft.dislikedDishes || [],
      tags: draft.tags || [],
      updated: new Date().toISOString()
    };
    try { writeVisits([saved, ...readVisits().filter((visit) => visit.key !== saved.key)]); }
    catch (_) { showToast("此浏览器无法保存评价，请检查存储空间。"); return; }
    state.activeModal = state.reviewReturn;
    state.reviewDraft = null;
    render();
    showToast("餐后反馈已记录 · 口味画像已更新");
    if (state.profile.shareTaste && state.room) await updateRoomProfile();
  }

  async function deleteMealReview(key) {
    if (!key) return;
    writeVisits(readVisits().filter((visit) => visit.key !== key));
    state.activeModal = state.reviewReturn;
    state.reviewDraft = null;
    render();
    showToast("已删除该条用餐记录");
    if (state.profile.shareTaste && state.room) await updateRoomProfile();
  }

  async function updateRoomProfile() {
    const participant = roomParticipant();
    try {
      const updated = await sync.mutateRoom(state.room.room_code, (room) => {
        room.participants[state.profile.uid] = participant;
        return room;
      }, { name: "profile", payload: participant });
      handleIncomingRoomState(updated);
    } catch (error) { showToast(error.message); }
  }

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

  function handleDishImgError(event) {
    const image = event.target;
    if (!image.classList?.contains("dish-img")) return;
    const figure = image.closest("figure");
    if (figure) {
      figure.closest(".dish-card")?.classList.remove("has-photo");
      const source = figure.querySelector("a");
      const info = figure.nextElementSibling;
      if (source && info) {
        source.textContent = "查看原图出处 ↗";
        info.append(source);
      }
      figure.remove();
    }
    else image.hidden = true;
  }

  function persistCustomRestaurants() {
    const baseIds = new Set(state.baseRestaurants.map((r) => r.id));
    const currentIds = new Set(state.restaurants.map((r) => r.id));
    const added = state.restaurants.filter((r) => !baseIds.has(r.id));
    const deletedIds = state.baseRestaurants.filter((r) => !currentIds.has(r.id)).map((r) => r.id);
    if (!added.length && !deletedIds.length) {
      localStorage.removeItem(CUSTOM_RESTS_KEY);
    } else {
      localStorage.setItem(CUSTOM_RESTS_KEY, JSON.stringify({ added, deletedIds }));
    }
  }

  async function loadRestaurants() {
    let baseList = [];
    const endpoints = sync.isCloudMode() ? ["/api/restaurants", "./data/restaurants.json"] : ["./data/restaurants.json"];
    for (const endpoint of endpoints) {
      try {
        const response = await fetch(endpoint, { cache: "no-cache" });
        if (!response.ok) continue;
        const records = await response.json();
        if (Array.isArray(records) && records.length) {
          baseList = records;
          break;
        }
      } catch (error) {
        console.warn("餐厅库读取失败", endpoint, error);
      }
    }
    state.baseRestaurants = baseList;
    try {
      const customRaw = localStorage.getItem(CUSTOM_RESTS_KEY);
      if (customRaw) {
        const parsed = JSON.parse(customRaw);
        if (parsed && !Array.isArray(parsed) && typeof parsed === "object") {
          const baseIds = new Set(baseList.map((r) => r.id));
          const deleted = new Set(Array.isArray(parsed.deletedIds) ? parsed.deletedIds : []);
          const added = Array.isArray(parsed.added) ? parsed.added.filter((r) => r?.id && !baseIds.has(r.id)) : [];
          state.restaurants = [...added, ...baseList.filter((r) => !deleted.has(r.id))];
          return;
        }
        if (Array.isArray(parsed) && parsed.length > 0) {
          const replacements = new Map(baseList.map((restaurant) => [restaurant.id, restaurant]));
          const savedIds = new Set(parsed.map((restaurant) => restaurant.id));
          state.restaurants = [
            ...parsed.map((restaurant) => replacements.get(restaurant.id) || restaurant),
            ...baseList.filter((restaurant) => restaurant.id.startsWith("ucl-fhrs-") && !savedIds.has(restaurant.id))
          ];
          return;
        }
      }
    } catch (_) {}
    state.restaurants = [...baseList];
  }

  function getRestaurantById(id) {
    return roomRestaurants().find((r) => r.id === id);
  }

  function roomRestaurants() {
    return sync.isCloudMode() ? state.baseRestaurants : state.restaurants;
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
  function filterEligibleRestaurants(room) {
    const f = room.filters || {};
    const participants = Object.values(room.participants || {});
    const mergedDietary = new Set();
    participants.forEach((p) => (p.dietary || []).forEach((d) => mergedDietary.add(d)));

    const zones = Array.isArray(f.zones) && f.zones.length > 0 ? f.zones : ["ucl_walk", "chinatown_soho", "kings_cross"];
    const excluded = new Set(f.excludedCuisines || []);
    const needBig = Boolean(f.needLargeTable) || participants.length >= 5;

    return roomRestaurants().filter((r) => {
      if (r.unavailable) return false;
      if (!zones.includes(r.zone)) return false;
      if (f.maxBudget > 0) {
        const prices = mainPriceRange(r);
        if (!prices || prices.low > f.maxBudget) return false;
      }
      if (excluded.has(r.cuisine)) return false;
      if (f.wantHotSoup && !(r.moodTags || []).includes("hot_soup")) return false;
      if (f.avoidCashOnly && r.cashOnly) return false;
      if (needBig && r.seatGroup5to6 === "hard") return false;
      if (f.noHeavyQueue && r.queueLevel === "high") return false;

      // 检查全员硬性忌口
      for (const dId of mergedDietary) {
        const rule = DIETARY_OPTIONS.find((opt) => opt.id === dId);
        if (rule && !rule.check(r.dietary || {})) return false;
      }
      return true;
    });
  }

  function shortlistTarget(room) {
    const configured = Math.round(Number(room.filters?.dealCount));
    return Number.isInteger(configured) && configured >= 2 && configured <= 20 ? configured : 3;
  }

  function randomTicket(size) {
    const bound = Math.floor(0x100000000 / size) * size;
    const sample = new Uint32Array(1);
    do crypto.getRandomValues(sample); while (sample[0] >= bound);
    return { ticket: sample[0], slot: sample[0] % size + 1, size };
  }

  function shuffleIds(restaurants) {
    const ids = restaurants.map((restaurant) => restaurant.id);
    for (let index = ids.length - 1; index > 0; index -= 1) {
      const other = randomTicket(index + 1).slot - 1;
      [ids[index], ids[other]] = [ids[other], ids[index]];
    }
    return ids;
  }

  function readQuickHistory() {
    try {
      const previous = JSON.parse(localStorage.getItem(QUICK_HISTORY_KEY));
      return Array.isArray(previous) ? previous.filter((id) => typeof id === "string") : [];
    } catch (_) { return []; }
  }

  function recordQuickExposure(id) {
    if (!id) return;
    const previous = readQuickHistory().filter((seen) => seen !== id);
    try { localStorage.setItem(QUICK_HISTORY_KEY, JSON.stringify([id, ...previous].slice(0, 24))); } catch (_) {}
  }

  function chooseFrom(pool) {
    if (pool.length < 2) return { winnerId: pool[0] };
    const random = randomTicket(pool.length);
    const winnerId = pool[random.slot - 1];
    return { winnerId, draw: { ...random, winnerId } };
  }

  function usesTwoRounds(room) {
    return room.filters?.selectionPolicy === "two_rounds";
  }

  // 快速盲投的第一轮：每人从全部候选里自己选，最多放入 N 家进公共箱。
  function pickRound(room) {
    return picksFirst(room) && room.status === "voting";
  }

  function picksFirst(room) {
    return Boolean(room) && usesTwoRounds(room) && room.filters?.mode === "quick" && room.filters.quickPick === true;
  }

  function pickLimit(room) {
    return Math.max(1, Math.min(shortlistTarget(room), room.candidate_ids?.length || 0));
  }

  function pickKey(room) {
    return ballotKey(room) + "_pick";
  }

  function savePicker() {
    if (!state.shortlist?.pick || !state.room) return;
    try {
      localStorage.setItem(pickKey(state.room), JSON.stringify({
        order: state.shortlist.order, decisions: state.shortlist.decisions
      }));
    } catch (_) {}
  }

  // 每个人自己的出场顺序：按房间的推荐设置，用自己的口味，避开最近看过和拉黑的店。
  function personalOrder(room) {
    const pool = room.candidate_ids.map(getRestaurantById).filter(Boolean);
    const policy = room.filters?.recentPolicy;
    if (policy === "random") return shuffleIds(pool);
    const sample = () => (randomTicket(0x100000000).ticket + 0.5) / 0x100000000;
    const ids = policy === "taste"
      ? window.EatTaste.orderByTaste(pool, [window.EatTaste.ownProfile(readVisits(), allKnownRestaurants(), state.profile.seedCategories || [])],
        sample, { mode: room.filters?.tasteMode, visitedIds: new Set(readVisits().map((visit) => visit.id)) })
      : shuffleIds(pool);
    const avoided = visitSummary().avoidIds;
    const recent = new Set(readQuickHistory().slice(0, 12));
    return [
      ...ids.filter((id) => !avoided.has(id) && !recent.has(id)),
      ...ids.filter((id) => !avoided.has(id) && recent.has(id)),
      ...ids.filter((id) => avoided.has(id))
    ];
  }

  function ensurePicker(room) {
    if (!pickRound(room) || (room.votes?.[state.profile.uid] && !state.editingVotesAfterSubmit)) return false;
    if (state.shortlist?.pick && state.shortlist.round === room.round) return true;
    let stored;
    try { stored = JSON.parse(localStorage.getItem(pickKey(room))); } catch (_) {}
    const ids = new Set(room.candidate_ids);
    const order = Array.isArray(stored?.order) && stored.order.length === ids.size && stored.order.every((id) => ids.has(id))
      ? stored.order : personalOrder(room);
    const decisions = !state.editingVotesAfterSubmit && Array.isArray(stored?.decisions)
      ? stored.decisions.filter((decision) => ids.has(decision?.id)) : [];
    const ownTaste = room.filters?.recentPolicy === "taste" && Object.keys(personalTaste()).length;
    state.shortlist = { pick: true, round: room.round, order, decisions, tasteCount: ownTaste ? 1 : 0, publishing: false };
    savePicker();
    return true;
  }

  function validBallotChoice(room, choice) {
    return VOTE_CHOICES.has(choice) && (room.status !== SECOND_ROUND || choice !== "meh");
  }

  function ballotLabels(room) {
    if (room.status === SECOND_ROUND) return { pass: "否决", like: "保留" };
    return { pass: "否决", like: usesTwoRounds(room) ? "想吃" : "保留" };
  }

  function ballotStageTitle(room) {
    if (room.result?.solo) return "一个人 · 选完直接抽签";
    if (room.status === SECOND_ROUND || /^(most_kept|kept_)/.test(room.result?.mode || "")) return "第二轮 · 筛选公共箱";
    return usesTwoRounds(room) ? "第一轮 · 投入公共箱" : "饭局投签台";
  }

  function emptyResult(mode) {
    return { mode, winnerId: null, survivorIds: [], stats: [] };
  }

  // 旧房间保留原有结算规则。
  function computeRoomResult(room) {
    const candidateIds = room.candidate_ids || [];
    const votesByUser = room.votes || {};
    const voterIds = Object.keys(votesByUser);

    const stats = candidateIds.map((rid) => {
      let likeCount = 0;
      let mehCount = 0;
      let passCount = 0;
      voterIds.forEach((uid) => {
        const v = (votesByUser[uid] || {})[rid];
        if (v === "pass") passCount += 1;
        else if (v === "like") likeCount += 1;
        else if (v === "meh") mehCount += 1;
      });
      return { id: rid, likeCount, mehCount, passCount };
    });

    if (room.status === SECOND_ROUND) {
      // 跳过即否决：有人跳过的店出局。剩下的每人每保留一家放一张签，保留的人越多，中签机会越大。
      const kept = stats.filter(({ likeCount, passCount }) => likeCount > 0 && passCount === 0);
      if (!kept.length) return { ...emptyResult("nothing_kept"), stats };
      const ticketIds = kept.flatMap(({ id, likeCount }) => Array(likeCount).fill(id));
      const survivorIds = kept.map(({ id }) => id);
      if (survivorIds.length === 1) {
        return { mode: "kept_single", winnerId: survivorIds[0], survivorIds, ticketIds, stats, voterCount: voterIds.length };
      }
      return { mode: "kept_tickets", ...chooseFrom(ticketIds), survivorIds, ticketIds, stats, voterCount: voterIds.length };
    }

    const survivors = stats.filter((s) => s.passCount === 0 && s.likeCount + s.mehCount > 0);

    if (survivors.length === 1) {
      return {
        mode: "unanimous_single",
        winnerId: survivors[0].id,
        survivorIds: [survivors[0].id],
        stats
      };
    }

    if (survivors.length >= 2) {
      const pool = survivors.map(({ id }) => id);
      return {
        mode: "unanimous_random",
        ...chooseFrom(pool),
        survivorIds: pool,
        stats
      };
    }

    // 0 家全员交集：按被删最少、喜欢最多、随便最多排序给一个妥协参考
    const sorted = [...stats].sort(
      (a, b) => a.passCount - b.passCount || b.likeCount - a.likeCount || b.mehCount - a.mehCount
    );
    return {
      mode: "no_intersection",
      winnerId: null,
      compromiseId: sorted[0] ? sorted[0].id : null,
      survivorIds: [],
      stats
    };
  }

  function advanceLocalRoom(room) {
    if (usesTwoRounds(room) && room.status !== SECOND_ROUND) {
      // 跳过即否决：有人跳过的店进不了公共箱。只在这一局内有效，新开一局不受影响。
      const ballots = Object.values(room.votes);
      const ids = room.candidate_ids.filter((id) => ballots.some((ballot) => ballot[id] === "like")
        && !ballots.some((ballot) => ballot[id] === "pass"));
      if (ids.length && Object.keys(room.participants).length === 1) {
        // 只有一个人：选完直接按选中的店抽签，不再自己筛第二遍。
        room.candidate_ids = ids;
        room.status = SECOND_ROUND;
        room.result = { ...computeRoomResult(room), solo: true };
        room.status = "revealed";
        return;
      }
      if (ids.length) {
        room.result = { mode: "shared_box", firstSubmissions: room.submissions };
        room.candidate_ids = ids;
        room.votes = {};
        room.submissions = {};
        room.round += 1;
        room.status = SECOND_ROUND;
        return;
      }
      room.result = emptyResult("empty_shared_box");
    } else {
      room.result = computeRoomResult(room);
    }
    room.status = "revealed";
  }

  function ballotKey(room) {
    return BALLOT_KEY + state.profile.uid + "_" + room.room_code + "_" + room.round + "_" + room.status;
  }

  function saveBallotDraft() {
    try {
      localStorage.setItem(ballotKey(state.room), JSON.stringify({
        votes: state.draftVotes,
        mehPresses: state.mehPresses,
        editing: state.editingVotesAfterSubmit
      }));
    } catch (_) {}
  }

  function loadBallotDraft(room) {
    let stored;
    try { stored = JSON.parse(localStorage.getItem(ballotKey(room))); } catch (_) {}
    const cached = stored?.votes || room.votes?.[state.profile.uid] || {};
    state.draftVotes = Object.fromEntries(room.candidate_ids.filter((id) => validBallotChoice(room, cached[id])).map((id) => [id, cached[id]]));
    state.mehPresses = Number.isSafeInteger(stored?.mehPresses) && stored.mehPresses >= 0
      ? stored.mehPresses : Object.values(state.draftVotes).filter((vote) => vote === "meh").length;
    state.editingVotesAfterSubmit = Boolean(stored?.editing);
    state.swipeIndex = nextUnmarkedIndex(room);
    state.swipeHistory = [];
    state.savingBallot = false;
    state.swipeMotion = null;
  }

  function nextUnmarkedIndex(room) {
    const index = room.candidate_ids.findIndex((id) => !state.draftVotes[id]);
    return index < 0 ? room.candidate_ids.length : index;
  }

  // 进入或同步房间状态
  function handleIncomingRoomState(nextRoom, fromSubscription = false) {
    const current = state.room;
    if (!current || current.room_code !== nextRoom.room_code || nextRoom.revision < current.revision) return;
    if (nextRoom.participants && !nextRoom.participants[state.profile.uid]) {
      exitRoom("你已被房主移出房间。");
      return;
    }
    const sameRound = nextRoom.round === current.round;
    const awaitingDraw = drawPending(current);
    if (sameRound && current.result?.winnerId && drawPending(nextRoom)) return;
    const sameStage = sameRound && nextRoom.status === current.status && awaitingDraw === drawPending(nextRoom);
    const ownBallotChanged = Boolean(current.votes?.[state.profile.uid]) !== Boolean(nextRoom.votes?.[state.profile.uid]);
    if (!sameRound || !BALLOT_STAGES.has(current.status)) {
      if (!sameStage) state.depositMotions = [];
    }
    const movingToSharedBox = nextRoom.status === SECOND_ROUND && nextRoom.round === current.round + 1
      && BALLOT_STAGES.has(current.status) && current.status !== SECOND_ROUND;
    const arrivals = sameRound && BALLOT_STAGES.has(current.status)
      ? queueDeposits(nextRoom, current) : [];
    if (movingToSharedBox && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const receipts = nextRoom.result.firstSubmissions;
      const votes = { ...current.votes, [state.profile.uid]: { ...state.draftVotes } };
      const first = { ...current, participants: nextRoom.participants, submissions: receipts,
        votes: Object.fromEntries(Object.keys(receipts).map((id) => [id, votes[id] || {}])) };
      queueDeposits(first, current);
      state.boxHandoff = first;
      const until = Math.max(performance.now(), ...state.depositMotions.map((motion) => motion.end));
      setTimeout(() => {
        if (state.boxHandoff !== first) return;
        state.boxHandoff = null;
        state.depositMotions = state.depositMotions.filter((motion) => motion.round === nextRoom.round);
        render();
      }, until - performance.now() + 140);
    }
    state.room = nextRoom;
    if (!sameStage) {
      if (!movingToSharedBox) state.boxHandoff = null;
      try { localStorage.removeItem(ballotKey(current)); } catch (_) {}
      state.shortlist = null;
      loadBallotDraft(nextRoom);
      cancelDraw();
      if (nextRoom.status === "revealed") {
        prepareDraw(nextRoom);
        if (!state.draw?.synced && !state.draw?.pending) rememberResult(nextRoom);
      }
    } else if (fromSubscription && !state.boxHandoff && BALLOT_STAGES.has(nextRoom.status)) {
      const progress = document.getElementById("ballot-progress");
      if (progress && !ownBallotChanged) {
        const disclosureOpen = progress.querySelector(".deposit-own")?.open;
        progress.innerHTML = ballotProgressContent(nextRoom);
        if (disclosureOpen) progress.querySelector(".deposit-own")?.setAttribute("open", "");
        tickCounters(progress, !reducedMotion());
        if (!reducedMotion()) scheduleBoxBumps();
        document.querySelectorAll("[data-waiting-members]").forEach((node) => {
          node.textContent = waitingMembers(nextRoom);
        });
        if (arrivals.length && progress.getBoundingClientRect().bottom < 60) {
          showToast(arrivals.join("、") + " 已放入候选签");
        }
        return;
      }
    }
    render({ scrollTop: !sameStage || ownBallotChanged });
  }

  // 创建房间
  async function onCreateRoom() {
    if (state.joiningRoom) return;
    state.joiningRoom = true;
    const roomCode = sync.isCloudMode()
      ? window.RoomSyncEngine.randomHex(8)
      : String(Math.floor(1000 + Math.random() * 9000));
    const roomObj = {
      room_code: roomCode,
      status: "lobby",
      host_id: state.profile.uid,
      round: 1,
      filters: { ...state.createForm, selectionPolicy: "two_rounds", quickPick: state.createForm.mode === "quick" },
      participants: {
        [state.profile.uid]: roomParticipant()
      },
      candidate_ids: [],
      seen_ids: [],
      votes: {},
      result: null,
      updated_at: new Date().toISOString()
    };

    try {
      const created = await sync.createRoom(roomObj);
      enterRoomSession(created);
    } catch (err) {
      showToast(err.message);
    } finally {
      state.joiningRoom = false;
    }
  }

  // 通过房间号加入房间
  async function onJoinRoomByCode(codeInput, catalogReady) {
    if (state.joiningRoom) return;
    const code = String(codeInput || "").trim().normalize("NFKC").toLowerCase();
    if (!code) {
      showToast("请输入房间号");
      return;
    }
    if (!/^(?:[0-9]{4}|[a-f0-9]{16})$/.test(code)) {
      showToast("请输入四位数字邀请码，或粘贴原来的房间号。");
      return false;
    }
    state.joiningRoom = true;
    try {
      const updated = await sync.mutateRoom(code, (r) => {
        r.participants = r.participants || {};
        if (usesTwoRounds(r) && r.status === SECOND_ROUND && !r.participants[state.profile.uid]) {
          throw new Error("第二轮已开始。等这轮结束再加入下一局。");
        }
        r.participants[state.profile.uid] = roomParticipant();
        return r;
      }, { name: "join", payload: roomParticipant() });
      await catalogReady;
      enterRoomSession(updated);
      return true;
    } catch (err) {
      if (catalogReady) { await catalogReady; render(); }
      showToast(err.message);
      return false;
    } finally {
      state.joiningRoom = false;
    }
  }

  function enterRoomSession(roomData) {
    state.room = roomData;
    state.screen = "room";
    loadBallotDraft(roomData);
    state.depositMotions = [];
    state.boxHandoff = null;
    cancelDraw();
    if (roomData.status === "revealed" && !hasOpenedCase(roomData)) {
      prepareDraw(roomData, !roomData.result?.drawAt);
    }
    if (!state.draw?.synced && !state.draw?.pending) rememberResult(roomData);

    const nextHash = "#room=" + roomData.room_code;
    if (location.hash !== nextHash) {
      history.replaceState(null, "", nextHash);
    }

    sync.subscribe(roomData.room_code, (incoming) => {
      if (incoming?.removed) {
        exitRoom("你已不在这个房间里（可能被房主移出或房间已过期）。");
        return;
      }
      const unlocked = drawPending(state.room) && incoming.result?.winnerId;
      if (incoming.revision != null && incoming.revision <= state.room?.revision && !unlocked) return;
      handleIncomingRoomState(incoming, true);
    });
    render({ scrollTop: true });
  }

  async function leaveRoom() {
    const room = state.room;
    const isHost = room?.host_id === state.profile.uid;
    const others = Object.keys(room?.participants || {}).filter((id) => id !== state.profile.uid);
    // 房主独自在房间时离开不改动房间，回来还是房主；有其他成员时把房主转给下一位成员。
    if (room && (!isHost || others.length)) {
      try {
        await sync.mutateRoom(room.room_code, (latest) => {
          delete latest.participants[state.profile.uid];
          if (latest.host_id === state.profile.uid) {
            const next = Object.keys(latest.participants)[0];
            if (!next) return null;
            latest.host_id = next;
          }
          if (latest.status !== "revealed") {
            delete latest.votes[state.profile.uid];
            if (latest.submissions) delete latest.submissions[state.profile.uid];
          }
          if (BALLOT_STAGES.has(latest.status) && Object.keys(latest.participants).every((id) => latest.votes[id])) {
            advanceLocalRoom(latest);
          }
          return latest;
        }, { name: "leave" });
      } catch (err) {
        showToast(err.message);
      }
    }
    exitRoom();
  }

  function exitRoom(message) {
    sync.unsubscribe();
    state.depositMotions = [];
    state.boxHandoff = null;
    cancelDraw();
    history.replaceState(null, "", location.pathname + location.search);
    state.room = null;
    state.shortlist = null;
    state.screen = "home";
    render({ scrollTop: true });
    if (message) showToast(message);
  }

  // 房主不等还没提交的人：按已收到的选择直接结算本轮，没交的人这轮视为弃权（不算否决）。
  async function forceAdvance() {
    const room = state.room;
    if (!room || room.host_id !== state.profile.uid || !BALLOT_STAGES.has(room.status)) return;
    const waiting = Object.keys(room.participants).filter((id) => !room.votes?.[id]).length;
    if (!Object.keys(room.votes || {}).length) {
      showToast("至少要有一个人提交后才能开箱。");
      return;
    }
    if (!confirm(`还有 ${waiting} 人没提交，这一轮按已交的选择直接开箱吗？没交的人这轮视为弃权。`)) return;
    try {
      const updated = await sync.mutateRoom(room.room_code, (latest) => {
        if (latest.round !== room.round || latest.status !== room.status) throw new Error("本轮已结束，请查看最新房间状态。");
        if (!Object.keys(latest.votes || {}).length) throw new Error("至少要有一个人提交后才能开箱。");
        advanceLocalRoom(latest);
        return latest;
      }, { name: "force", payload: { round: room.round } });
      handleIncomingRoomState(updated);
    } catch (error) {
      showToast(error.message);
    }
  }

  async function kickMember(uid) {
    const room = state.room;
    const member = room?.participants?.[uid];
    if (!member || room.host_id !== state.profile.uid || uid === state.profile.uid) return;
    if (!confirm(`把「${member.name}」移出房间吗？对方需要重新输入邀请码才能回来。`)) return;
    try {
      const updated = await sync.mutateRoom(room.room_code, (latest) => {
        if (!latest.participants[uid]) return null;
        delete latest.participants[uid];
        if (latest.status !== "revealed") {
          delete latest.votes[uid];
          if (latest.submissions) delete latest.submissions[uid];
        }
        if (BALLOT_STAGES.has(latest.status) && Object.keys(latest.participants).every((id) => latest.votes[id])) {
          advanceLocalRoom(latest);
        }
        return latest;
      }, { name: "kick", payload: { target: uid } });
      handleIncomingRoomState(updated);
    } catch (error) {
      showToast(error.message);
    }
  }

  function startShortlist() {
    const room = state.room;
    if (!room || room.host_id !== state.profile.uid) return;
    const eligible = filterEligibleRestaurants(room);
    const target = shortlistTarget(room);
    if (eligible.length < target) {
      showToast(`目前只有 ${eligible.length} 家符合条件，至少需要 ${target} 家。`);
      return;
    }
    const policy = room.filters?.recentPolicy;
    const profiles = policy === "taste" ? roomTastes(room) : [];
    const ids = policy === "taste" ? window.EatTaste.orderByTaste(eligible, profiles,
      () => (randomTicket(0x100000000).ticket + 0.5) / 0x100000000,
      { mode: room.filters?.tasteMode, visitedIds: new Set(readVisits().map((visit) => visit.id)) })
      : shuffleIds(eligible);
    const pure = policy === "random";
    const avoided = pure ? new Set() : visitSummary().avoidIds;
    const eligibleIds = new Set(ids);
    const recent = new Set(readQuickHistory().filter((id) => eligibleIds.has(id))
      .slice(0, Math.max(0, Math.min(2 * target, eligible.length - target))));
    const past = new Set([...(room.seen_ids || []), ...(room.candidate_ids || [])]);
    const ordered = pure ? ids : [
      ...ids.filter((id) => !avoided.has(id) && !past.has(id) && !recent.has(id)),
      ...ids.filter((id) => !avoided.has(id) && !past.has(id) && recent.has(id)),
      ...ids.filter((id) => !avoided.has(id) && past.has(id)),
      ...ids.filter((id) => avoided.has(id))
    ];
    state.shortlist = {
      order: ordered,
      decisions: [],
      tasteCount: profiles.length,
      publishing: false
    };
    recordQuickExposure(getShortlist(room).upcoming[0]);
    render();
  }

  function getShortlist(room) {
    const draft = state.shortlist;
    const eligible = new Set(draft.pick ? room.candidate_ids : filterEligibleRestaurants(room).map((restaurant) => restaurant.id));
    const considered = new Set(draft.decisions.map(({ id }) => id));
    const kept = draft.decisions.filter(({ id, keep }) => keep && eligible.has(id)).map(({ id }) => id);
    const ordered = new Set(draft.order);
    const order = [...draft.order, ...[...eligible].filter((id) => !ordered.has(id))];
    const upcoming = order.filter((id) => eligible.has(id) && !considered.has(id)).slice(0, 3);
    return { target: draft.pick ? pickLimit(room) : shortlistTarget(room), kept, next: upcoming[0], upcoming, eligibleCount: eligible.size };
  }

  function reviewCandidate(id, keep) {
    if (!state.shortlist || state.shortlist.publishing) return;
    const shortlist = getShortlist(state.room);
    if (id !== shortlist.next || shortlist.kept.length >= shortlist.target) return;
    state.shortlist.decisions.push({ id, keep });
    const updated = getShortlist(state.room);
    if (updated.kept.length < updated.target) recordQuickExposure(updated.next);
    state.shortlist.motion = keep ? "kept" : "skipped";
    savePicker();
    const action = document.activeElement?.dataset.action;
    render();
    if (state.shortlist.pick && updated.kept.length >= updated.target) {
      const draft = state.shortlist;
      setTimeout(() => {
        if (state.shortlist !== draft) return;
        const { kept, target } = getShortlist(state.room);
        if (kept.length === target) void submitPicks();
      }, reducedMotion() ? 0 : 420);
    }
    if (action && ["keep-candidate", "skip-candidate"].includes(action)) {
      const next = document.querySelector(`[data-action="${action}"]`)
        || document.querySelector('[data-action="publish-shortlist"]');
      next?.focus({ preventScroll: true });
    }
  }

  async function submitPicks() {
    const draft = state.shortlist;
    const room = state.room;
    if (!draft?.pick || draft.publishing || !pickRound(room)) return;
    const kept = getShortlist(room).kept;
    if (!kept.length) {
      showToast("至少放入 1 家餐厅");
      return;
    }
    // 刷到时点了「否决」的店一起提交：只要有人否决，这家就进不了公共箱。
    const candidates = new Set(room.candidate_ids);
    const vetoes = draft.decisions.filter(({ id, keep }) => !keep && candidates.has(id)).map(({ id }) => id);
    state.draftVotes = Object.fromEntries([...vetoes.map((id) => [id, "pass"]), ...kept.map((id) => [id, "like"])]);
    draft.publishing = true;
    render();
    await submitMyVotes();
    if (state.shortlist === draft) {
      draft.publishing = false;
      if (state.room?.votes?.[state.profile.uid] && !state.editingVotesAfterSubmit) state.shortlist = null;
      render();
    }
  }

  async function startPicking() {
    const room = state.room;
    if (!room || room.host_id !== state.profile.uid || state.joiningRoom) return;
    state.joiningRoom = true;
    try {
      const updated = await sync.mutateRoom(room.room_code, (latest) => {
        if (latest.status !== room.status || latest.round !== room.round) {
          throw new Error("房间已进入新阶段，请查看最新状态。");
        }
        const candidates = filterEligibleRestaurants(latest).map((restaurant) => restaurant.id).slice(0, 250);
        if (!candidates.length) throw new Error("没有餐厅符合当前条件。");
        if (latest.status === "revealed") latest.round += 1;
        latest.status = "voting";
        latest.candidate_ids = candidates;
        latest.seen_ids = [];
        latest.votes = {};
        latest.submissions = {};
        latest.result = null;
        return latest;
      }, { name: "deal" });
      handleIncomingRoomState(updated);
    } catch (err) {
      showToast(err.message);
    } finally {
      state.joiningRoom = false;
    }
  }

  async function publishShortlist() {
    const draft = state.shortlist;
    if (draft?.pick) return submitPicks();
    const room = state.room;
    if (!room || !draft || draft.publishing || room.host_id !== state.profile.uid) return;
    const confirmed = getShortlist(room);
    if (confirmed.kept.length !== confirmed.target) return;
    draft.publishing = true;
    render();
    try {
      const updated = await sync.mutateRoom(room.room_code, (latest) => {
        if (latest.round !== room.round || latest.status !== room.status) {
          throw new Error("房间已进入新阶段，请查看最新状态。");
        }
        const current = getShortlist(latest);
        if (current.kept.length !== current.target) {
          handleIncomingRoomState(latest);
          throw new Error("成员或忌口已更新，请补齐符合条件的候选。");
        }
        latest.round += latest.status === "revealed" ? 1 : 0;
        latest.status = "voting";
        latest.candidate_ids = current.kept;
        latest.seen_ids = [...new Set([...(latest.seen_ids || []), ...draft.decisions.map(({ id }) => id)])];
        latest.votes = {};
        latest.submissions = {};
        latest.result = null;
        return latest;
      }, { name: "deal" });
      handleIncomingRoomState(updated);
    } catch (err) {
      showToast(err.message);
    } finally {
      draft.publishing = false;
      if (state.shortlist === draft) render();
    }
  }

  async function startFullScreening() {
    const room = state.room;
    if (!room || room.host_id !== state.profile.uid || state.joiningRoom) return;
    state.joiningRoom = true;
    try {
      const updated = await sync.mutateRoom(room.room_code, (latest) => {
        if (latest.status !== room.status || latest.round !== room.round) {
          throw new Error("房间已进入新阶段，请查看最新状态。");
        }
        const candidates = filterEligibleRestaurants(latest).map((restaurant) => restaurant.id);
        if (!candidates.length) throw new Error("没有餐厅符合当前条件。");
        if (latest.status === "revealed") latest.round += 1;
        latest.status = "screening";
        latest.candidate_ids = candidates;
        latest.seen_ids = [];
        latest.votes = {};
        latest.submissions = {};
        latest.result = null;
        return latest;
      }, { name: "screen" });
      handleIncomingRoomState(updated);
    } catch (err) {
      showToast(err.message);
    } finally {
      state.joiningRoom = false;
    }
  }

  // 提交当前用户的盲投；若全员收齐则自动结算并随机拍板
  async function submitMyVotes() {
    const room = state.room;
    if (!room || state.savingBallot || !BALLOT_STAGES.has(room.status)) return;
    const picking = pickRound(room);
    const votes = picking
      ? Object.fromEntries(Object.entries(state.draftVotes).filter(([id, choice]) => (choice === "like" || choice === "pass") && room.candidate_ids.includes(id)))
      : Object.fromEntries(room.candidate_ids.map((id) => [id, state.draftVotes[id]]));
    const count = picking ? Object.values(votes).filter((choice) => choice === "like").length : Object.keys(votes).length;
    if (picking ? count < 1 || count > pickLimit(room) : Object.values(votes).some((choice) => !validBallotChoice(room, choice))) {
      showToast(picking ? `请放入 1 到 ${pickLimit(room)} 家餐厅。` : "请给每家餐厅标记一个选择。");
      return;
    }
    state.savingBallot = true;
    updateBallotControls();

    try {
      const updated = await sync.mutateRoom(room.room_code, (r) => {
        if (r.round !== room.round || r.status !== room.status) throw new Error("本轮已结束，请查看最新房间状态。");
        recordLocalBallot(r, state.profile.uid, votes);
        if (Object.keys(r.participants).every((id) => r.votes[id])) advanceLocalRoom(r);
        return r;
      }, { name: "vote", payload: { round: room.round, votes } });
      try { localStorage.removeItem(ballotKey(room)); } catch (_) {}
      if (state.room?.room_code === room.room_code && state.room.round === room.round) {
        state.editingVotesAfterSubmit = false;
        state.savingBallot = false;
        saveBallotDraft();
        showToast(usesTwoRounds(room) ? `${room.status === SECOND_ROUND ? "第二" : "第一"}轮已提交` : room.status === "screening" ? "初筛已提交" : "投票已提交");
      }
      handleIncomingRoomState(updated);
    } catch (err) {
      showToast(err.message);
    } finally {
      if (state.room?.room_code === room.room_code && state.room.round === room.round) {
        state.savingBallot = false;
        updateBallotControls();
      }
    }
  }

  // 本地沙盒模式下：一键模拟一位虚拟课友进房并随机盲投，方便单人秒测完整流程
  async function simulateClassmateAction() {
    if (!state.room) return;
    const names = ["Alex", "小陈", "Chloe", "阿杰", "Mia"];
    let message;

    const updated = await sync.mutateRoom(state.room.room_code, (r) => {
      if (r.status === "revealed") return null;
      const participants = Object.keys(r.participants);
      const bots = participants.filter((id) => id.startsWith("bot_"));
      if (r.status === "lobby" || bots.length === 0) {
        const botId = "bot_" + crypto.randomUUID();
        const botName = names[participants.length % names.length];
        const avatar = AVATARS[Math.floor(Math.random() * AVATARS.length)];
        r.participants[botId] = { uid: botId, name: botName + "(模拟)", avatar, dietary: [] };
        bots.push(botId);
        message = `已模拟课友 ${botName} 加入！`;
      }
      if (r.status === "lobby") return r;

      const pendingBots = bots.filter((id) => !r.votes[id]);
      if (pendingBots.length === 0) {
        message = "模拟课友已完成投票";
        return null;
      }
      for (const botId of pendingBots) {
        const ballot = pickRound(r)
          ? Object.fromEntries(shuffleIds(r.candidate_ids.map((id) => ({ id }))).slice(0, pickLimit(r)).map((id) => [id, "like"]))
          : Object.fromEntries(r.candidate_ids.map((cid, index) => {
          const roll = Math.random();
          return [cid, index === 0 || roll < (r.status === SECOND_ROUND ? 0.85 : 0.62) ? "like"
            : r.status !== SECOND_ROUND && roll < 0.78 ? "meh" : "pass"];
          }));
        recordLocalBallot(r, botId, ballot);
      }
      if (Object.keys(r.participants).every((id) => r.votes[id])) {
        advanceLocalRoom(r);
      }
      message = `${pendingBots.length} 位模拟课友已完成盲投！`;
      return r;
    });
    if (message) showToast(message);
    handleIncomingRoomState(updated);
  }

  // ============================================================
  // 渲染餐厅详情卡片（滑卡模式 & 列表模式共用信息核心）
  // ============================================================
  const primedDishPhotos = new Map();

  function primeCandidatePhotos(ids) {
    if (navigator.connection?.saveData) return;
    for (const id of ids) {
      const photo = getRestaurantById(id)?.signatureDishes?.find((dish) => dish.photo?.url)?.photo;
      if (!photo || primedDishPhotos.has(photo.url)) continue;
      const img = new Image();
      img.fetchPriority = "low";
      img.decoding = "async";
      img.onerror = () => {
        if (primedDishPhotos.get(photo.url) === img) primedDishPhotos.delete(photo.url);
      };
      primedDishPhotos.set(photo.url, img);
      img.src = photo.url;
      if (primedDishPhotos.size > 16) primedDishPhotos.delete(primedDishPhotos.keys().next().value);
    }
  }

  function renderRestaurantCardInner(r, extraFooterHtml = "", prioritizePhoto = false) {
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

    const voteState = state.draftVotes[r.id];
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
            ${renderPersonalMemory(r)}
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

  // ============================================================
  // 视图渲染总控
  // ============================================================
  let renderedModalKey = null;
  let renderedMainScene = "";
  let lastPress = null;
  const tickMemory = new Map();

  // 动效参数集中在这里：时长单位 ms，曲线与 CSS 里的 --ease-spring / --ease-exit 一致。
  const MOTION = {
    spring: "cubic-bezier(0.22, 1, 0.36, 1)",
    pop: "cubic-bezier(0.34, 1.56, 0.64, 1)",
    scenes: {
      forward: { axis: "x", from: 28, duration: 420, delay: 20, stagger: 40, scale: 1 },
      back: { axis: "x", from: -28, duration: 400, delay: 20, stagger: 36, scale: 1 },
      tabs: { axis: "x", from: 14, duration: 260, delay: 30, stagger: 0, scale: 1 },
      reveal: { axis: "y", from: 20, duration: 520, delay: 20, stagger: 70, scale: 0.97 }
    }
  };

  function reducedMotion() {
    return matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  // 新页面里需要依次落下的"纸片"：主区域的直接子元素；很高的布局容器再往里拆一层。
  function sceneBlocks(main, skip) {
    const limit = innerHeight + 40;
    const blocks = [];
    const visit = (parent, depth) => {
      for (const child of parent.children) {
        if (skip && child === skip) continue;
        if (skip && child.contains(skip)) {
          if (depth < 2) visit(child, depth + 1);
          continue;
        }
        const rect = child.getBoundingClientRect();
        if (!rect.height || rect.top > limit) continue;
        if (depth < 2 && rect.height > innerHeight * 0.85 && child.children.length > 1) {
          visit(child, depth + 1);
          continue;
        }
        blocks.push(child);
      }
    };
    visit(main, 0);
    return blocks.slice(0, 9);
  }

  function landBlocks(blocks, preset) {
    // 只有一两张大卡片时，卡片里的内容在卡片落定后再依次出现，层次更清楚。
    if (blocks.length <= 2 && preset.stagger) {
      const host = blocks.find((element) => element.getBoundingClientRect().height > 220);
      const body = host?.querySelector(":scope > .window-body") || host;
      const inner = body ? [...body.children].filter((element) => element.getBoundingClientRect().top < innerHeight) : [];
      inner.slice(0, 7).forEach((element, index) => {
        element.animate([
          { opacity: 0, transform: preset.axis === "x" ? `translate3d(${Math.sign(preset.from) * 12}px, 0, 0)` : `translate3d(0, ${Math.sign(preset.from) * 10}px, 0)` },
          { opacity: 1, transform: "none" }
        ], { duration: 340, delay: preset.delay + 100 + index * 35, easing: MOTION.spring, fill: "backwards" });
      });
    }
    blocks.forEach((element, index) => {
      const offset = preset.axis === "x" ? `translate3d(${preset.from}px, 0, 0)` : `translate3d(0, ${preset.from}px, 0)`;
      const start = { opacity: 0, transform: `${offset} scale(${preset.scale})` };
      const end = { opacity: 1, transform: "none" };
      // 纸片落桌：硬投影从贴紧到正常距离。只处理单层投影，避免插值出错。
      const shadow = getComputedStyle(element).boxShadow;
      if (shadow && shadow !== "none" && !/\),/.test(shadow)) {
        start.boxShadow = shadow.replace(/-?\d+(\.\d+)?px/g, "0px");
        end.boxShadow = shadow;
      }
      element.animate([start, end], {
        duration: preset.duration,
        delay: preset.delay + Math.min(index, 6) * preset.stagger,
        easing: MOTION.spring,
        fill: "backwards"
      });
    });
  }

  // 同一屏里的按钮重新渲染后，给刚按下的那个一个轻微回弹，替代瞬间跳变。
  function popLastPress(app) {
    const press = lastPress;
    lastPress = null;
    if (!press || performance.now() - press.time > 600) return;
    const target = [...app.querySelectorAll(`[data-action="${CSS.escape(press.action)}"]`)]
      .find((element) => pressKey(element) === press.key);
    if (target && !target.classList.contains("chip")) {
      target.animate([{ transform: "scale(0.93)" }, { transform: "scale(1)" }], { duration: 280, easing: MOTION.pop });
    }
  }

  function pressKey(element) {
    const data = element.dataset;
    return data.id ?? data.value ?? data.mode ?? data.flag ?? data.choice ?? data.modal ?? data.count ?? "";
  }

  // 带 data-tick 的计数变化时翻一下，让人注意到数字变了。
  function tickCounters(root, animate) {
    root.querySelectorAll("[data-tick]").forEach((element) => {
      const key = element.dataset.tick;
      const value = element.textContent;
      const previous = tickMemory.get(key);
      tickMemory.set(key, value);
      if (!animate || previous === undefined || previous === value) return;
      element.animate([
        { transform: "translateY(-55%)", opacity: 0 },
        { transform: "translateY(8%)", opacity: 1, offset: 0.7 },
        { transform: "none", opacity: 1 }
      ], { duration: 300, easing: MOTION.spring });
    });
  }
  let outgoingScene = null;

  function mainScene() {
    if (state.screen !== "room" || !state.room) return "home";
    if (pickRound(state.room) && !state.draw) {
      return state.room.votes?.[state.profile.uid] && !state.editingVotesAfterSubmit ? "voting-waiting" : "pick";
    }
    if (state.shortlist) return "shortlist";
    if (state.draw) return state.draw.phase === "packing" ? "packing" : "draw";
    if (state.boxHandoff) return "shared-box-handoff";
    const { status, votes } = state.room;
    if (BALLOT_STAGES.has(status) && votes?.[state.profile.uid] && !state.editingVotesAfterSubmit) {
      return status + "-waiting";
    }
    if (status === "voting" || status === SECOND_ROUND) return status + "-" + state.voteViewMode;
    return status;
  }

  function sceneMotion(from, to) {
    if (to === "home" || (from === "shortlist" && (to === "lobby" || to === "revealed"))) return "back";
    if (to === "draw" || to === "revealed") return "reveal";
    const previousBallot = from.match(/^(.+)-(swipe|list)$/)?.[1];
    if (previousBallot && to.match(/^(.+)-(swipe|list)$/)?.[1] === previousBallot) return "tabs";
    return "forward";
  }

  function closeModal(nextModal = null) {
    if (nextModal) {
      state.activeModal = nextModal;
      render();
      return;
    }
    const backdrop = document.querySelector(".modal-backdrop");
    if (!backdrop || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      state.activeModal = null;
      render();
      return;
    }
    if (backdrop.classList.contains("is-closing")) return;
    const closing = state.activeModal;
    backdrop.classList.remove("is-steady", "is-switching");
    backdrop.classList.add("is-closing");
    const finish = () => {
      clearTimeout(timer);
      backdrop.removeEventListener("animationend", onEnd);
      if (state.activeModal !== closing) return;
      state.activeModal = null;
      render();
    };
    const onEnd = (event) => {
      if (event.target === backdrop) finish();
    };
    const timer = setTimeout(finish, 205);
    backdrop.addEventListener("animationend", onEnd);
  }

  function render({ scrollTop = false, focus = "" } = {}) {
    const app = document.getElementById("app");
    if (!app) return;
    const main = app.querySelector("#main-view");
    const nextScene = mainScene();
    const animated = document.visibilityState !== "hidden" && !reducedMotion();
    const motion = main && renderedMainScene !== nextScene && !state.activeModal && !renderedModalKey && animated
      ? sceneMotion(renderedMainScene, nextScene) : "";
    const oldBounds = motion ? main.getBoundingClientRect() : null;
    const oldDesk = motion ? main.querySelector("#ballot-progress") : null;
    const oldDeskRect = oldDesk?.getBoundingClientRect();
    const oldContent = motion ? [...main.children] : [];
    const copy = motion ? main.cloneNode(false) : null;
    if (motion) outgoingScene?.remove();

    renderApp(app);
    window.EatGuide?.onRender({ scene: mainScene(), room: { isHost: state.room?.host_id === state.profile.uid },
      modalOpen: Boolean(state.activeModal) });
    if (scrollTop) window.scrollTo({ top: 0, left: 0, behavior: "instant" });
    if (focus) app.querySelector(focus)?.focus({ preventScroll: true });
    tickCounters(app, animated && !motion);
    if (animated) scheduleBoxBumps();
    if (state.toast) requestAnimationFrame(placeToastSlot);
    if (!motion && animated) popLastPress(app);
    else lastPress = null;
    if (copy) {
      const newDesk = main.querySelector("#ballot-progress");
      const sharesDesk = Boolean(newDesk && oldDesk);
      if (sharesDesk) {
        // 投签台在两页之间保持连续：从旧位置滑到新位置，而不是消失再出现。
        // 旧副本里只把它隐藏、保留占位，其余旧内容才不会上移叠到新投签台上。
        oldDesk.style.visibility = "hidden";
        const newRect = newDesk.getBoundingClientRect();
        const limit = innerHeight * 0.6;
        const dx = oldDeskRect.left - newRect.left;
        const dy = Math.max(-limit, Math.min(limit, oldDeskRect.top - newRect.top));
        if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
          newDesk.animate([{ transform: `translate3d(${dx}px, ${dy}px, 0)` }, { transform: "none" }],
            { duration: 480, easing: MOTION.spring });
        }
      }
      landBlocks(sceneBlocks(main, sharesDesk ? newDesk : null), MOTION.scenes[motion] || MOTION.scenes.forward);

      // Only the departing content is inert. The incoming page is already interactive.
      const layer = document.createElement("div");
      layer.className = "scene-overlay";
      layer.dataset.motion = motion;
      layer.inert = true;
      layer.setAttribute("aria-hidden", "true");
      copy.removeAttribute("id");
      copy.removeAttribute("data-motion");
      copy.classList.remove("scene-enter", "scene-desk-stays");
      copy.classList.add("scene-copy");
      Object.assign(copy.style, { top: oldBounds.top + "px", left: oldBounds.left + "px", width: oldBounds.width + "px" });
      copy.append(...oldContent);
      copy.querySelectorAll("[id], [data-gesture]").forEach((element) => {
        element.removeAttribute("id");
        element.removeAttribute("data-gesture");
      });
      layer.append(copy);
      layer.addEventListener("animationend", () => {
        layer.remove();
        if (outgoingScene === layer) outgoingScene = null;
      }, { once: true });
      outgoingScene = layer;
      document.body.append(layer);
      main.dataset.motion = motion;
    }
  }

  function renderApp(app) {
    const previousModal = renderedModalKey;
    const modalWasSame = Boolean(state.activeModal && renderedModalKey === state.activeModal);
    const prevModalScroll = modalWasSame ? app.querySelector(".modal-sheet")?.scrollTop ?? 0 : 0;
    const prevPickerScroll = modalWasSame ? app.querySelector(".quick-log-list")?.scrollTop ?? 0 : 0;
    const prevLibScroll = modalWasSame ? app.querySelector(".library-list")?.scrollTop ?? 0 : 0;
    renderedModalKey = state.activeModal;
    const scene = mainScene();
    renderedMainScene = scene;

    state.cancelSwipe?.();
    state.cancelSwipe = null;
    stopDrawFrame();

    if (!app.querySelector("#main-view")) {
      app.innerHTML = `
        <header class="topbar"></header>
        <div class="toast-slot" role="status" aria-live="polite"></div>
        <main id="main-view"></main>
        <div id="modal-root"></div>`;
    }
    const header = app.querySelector(".topbar");
    const profileLabel = `${state.profile.avatar} ${state.profile.name}${state.profile.dietary.length ? ` (${state.profile.dietary.length}忌口)` : ""}`;
    if (header.dataset.profile !== profileLabel) {
      header.dataset.profile = profileLabel;
      header.innerHTML = `
        <button class="brand" data-action="go-home" aria-label="今天吃啥首页">
          <span class="brand-mascot">${window.EatMascot.renderSvg({ face: "bean", size: 34, showTicket: true })}</span>
          <span class="brand-title">今天吃啥</span>
        </button>
        <div class="topbar-actions">
          <span class="connection-label ${sync.isCloudMode() ? "online" : ""}">${sync.isCloudMode() ? "联机模式" : "本地体验"}</span>
          <button class="topbar-help" data-action="open-guide" aria-label="使用说明" title="使用说明">?</button>
          <button class="icon-pill topbar-user-pill" data-action="open-modal" data-modal="profile">${escapeHtml(profileLabel)}</button>
        </div>`;
    }
    document.body.dataset.sceneTheme = ["draw", "revealed"].includes(scene) ? "draw" : "main";
    const main = app.querySelector("#main-view");
    main.dataset.scene = scene;
    main.className = state.screen === "room" ? "room-workspace" : "home-workspace";
    main.style.setProperty("--meh-scale", mehScale());
    main.innerHTML = state.screen === "room" && state.room ? renderRoomScreen() : renderHomeScreen();
    delete main.dataset.motion;
    app.querySelector("#modal-root").innerHTML = renderModal();
    if (previousModal && state.activeModal && !modalWasSame) {
      app.querySelector(".modal-backdrop")?.classList.add("is-switching");
    }

    if (modalWasSame) {
      const backdrop = app.querySelector(".modal-backdrop");
      const sheet = app.querySelector(".modal-sheet");
      const picker = app.querySelector(".quick-log-list");
      const lib = app.querySelector(".library-list");
      backdrop?.classList.add("is-steady");
      if (sheet) sheet.scrollTop = prevModalScroll;
      if (picker) picker.scrollTop = prevPickerScroll;
      if (lib) lib.scrollTop = prevLibScroll;
    }
    const toastSlot = app.querySelector(".toast-slot");
    if (state.toast && state.toast.parentElement !== toastSlot) toastSlot.append(state.toast);
    document.body.classList.toggle("modal-open", Boolean(state.activeModal));
    bindEvents();
    bindSwipeGesture();
    state.swipeMotion = null;
    state.resultMotion = false;
    if (state.shortlist) state.shortlist.motion = null;
    if (state.draw) animateDraw();
  }

  function renderHomeScreen() {
    const f = state.createForm;
    const totalAvailable = roomRestaurants().filter((restaurant) => !restaurant.unavailable).length;
    const previewPoolCount = filterEligibleRestaurants({
      filters: f,
      participants: { [state.profile.uid]: state.profile }
    }).length;
    const tapHint = state.mascot.taps >= 2 ? `再戳 ${5 - state.mascot.taps} 下` : "";

    return `
      <div class="home-hero">
        <div class="hero-sticky">
          <h1>今天<span class="hero-pink-box">吃啥</span>？</h1>
          <p>把想吃的投进签箱，一起开箱拍板。</p>
          <small>收录 ${totalAvailable} 家周边好店 · Google Maps 真实评分</small>
          <button type="button" class="hero-guide-btn" data-action="start-guide">
            <span aria-hidden="true">💡</span> 第一次用？30 秒看懂流程</button>
        </div>
        <div class="hero-mascot-wrap">
          <button type="button" class="hero-mascot-btn ${state.mascot.spin ? "m-spin" : "m-bob"}"
                  data-action="poke-mascot" data-mascot-live aria-label="戳签箱测今日饭运">
            ${window.EatMascot.renderSvg({ face: state.mascot.face, size: 96, showTicket: true })}
            ${state.mascot.say ? `<span class="mascot-bubble">${escapeHtml(state.mascot.say)}</span>` : ""}
          </button>
          <span class="hero-mascot-hint" data-mascot-tap-hint>${escapeHtml(tapHint)}</span>
        </div>
      </div>
      ${state.mascot.fortune ? `
        <section class="fortune-slip-card" role="status" aria-live="polite">
          <div>
            <div><span class="fortune-slip-badge">今日饭运</span><strong>${escapeHtml(state.mascot.fortune.text)}</strong></div>
            <p>${escapeHtml(state.mascot.fortune.sub)}</p>
          </div>
          <button type="button" class="plain-action" data-action="dismiss-fortune">收起</button>
        </section>` : ""}
      <div class="home-layout">
      <section class="panel filter-window">
        <div class="window-bar"><h2><span class="win-dots"><i></i><i></i><i></i></span>开一局.exe</h2><span class="window-meta"><span data-tick="pool-count">${String(previewPoolCount).padStart(2, "0")}</span> 家可选</span></div>
        <div class="window-body">
        <div class="mode-picker" aria-label="选店方式">
          <button class="mode-option" type="button" data-action="set-room-mode" data-mode="quick" aria-pressed="${f.mode === "quick"}">
            <strong>快速盲投</strong><small>每人先放几家进公共箱，再一起筛</small>
          </button>
          <button class="mode-option" type="button" data-action="set-room-mode" data-mode="full" aria-pressed="${f.mode === "full"}">
            <strong>完整筛选</strong><small>全员把整库过一遍，剩下的抽签</small>
          </button>
        </div>

        <div class="section-label">
          <span>觅食区域</span>
          <span class="section-hint">可多选</span>
        </div>
        <div class="chip-group zone-pills">
          <button type="button" class="chip ${f.zones.length === ZONE_OPTIONS.length ? "active" : ""}"
                  data-action="all-zones" aria-pressed="${f.zones.length === ZONE_OPTIONS.length}">全部区域</button>
          ${ZONE_OPTIONS.map(
            (z) => `
            <button type="button" class="chip ${f.zones.includes(z.id) ? "active" : ""}"
                    data-action="toggle-zone" data-id="${z.id}">${escapeHtml(z.label)} <span class="zone-count">${zoneCountFor(z.id)}</span></button>`
          ).join("")}
        </div>

        <div class="section-label">
          <span>每份主菜预算</span>
          <span class="section-hint">按已核菜单价</span>
        </div>
        <div class="chip-group">
          ${[
            { val: 0, text: "不限预算" },
            { val: 15, text: "≤ £15 简餐" },
            { val: 20, text: "≤ £20 日常" },
            { val: 28, text: "≤ £28 聚餐" }
          ]
            .map(
              (b) => `
              <button type="button" class="chip ${f.maxBudget === b.val ? "active" : ""}"
                      data-action="set-budget" data-val="${b.val}" aria-pressed="${f.maxBudget === b.val}">${b.text}</button>`
            )
            .join("")}
        </div>

        <details class="setup-advanced" ${state.showAdvanced ? "open" : ""}>
        <summary>${f.mode === "quick" ? "菜系、就餐偏好和推荐顺序" : "菜系和就餐偏好"}</summary>
        <div class="section-label">
          <span>今天不想吃</span>
          <span class="section-hint">点选排除</span>
        </div>
        <div class="chip-group">
          ${CUISINE_OPTIONS.map(
            (c) => `
            <button type="button" class="chip exclude ${f.excludedCuisines.includes(c.id) ? "active" : ""}"
                    data-action="toggle-exclude" data-id="${c.id}">${c.label}</button>`
          ).join("")}
        </div>

        <div class="section-label">
          <span>排雷偏好</span>
          <span class="section-hint">${previewPoolCount} 家符合</span>
        </div>
        <div class="chip-group" style="margin-bottom: 14px;">
          <button type="button" class="chip ${f.wantHotSoup ? "active" : ""}" data-action="toggle-flag" data-flag="wantHotSoup">🍲 想喝热汤暖胃</button>
          <button type="button" class="chip ${f.avoidCashOnly ? "active" : ""}" data-action="toggle-flag" data-flag="avoidCashOnly">💳 避开 Cash Only</button>
          <button type="button" class="chip ${f.needLargeTable ? "active" : ""}" data-action="toggle-flag" data-flag="needLargeTable">👥 5人+需大桌好坐</button>
          <button type="button" class="chip ${f.noHeavyQueue ? "active" : ""}" data-action="toggle-flag" data-flag="noHeavyQueue">⚡ 赶时间不排长队</button>
        </div>
        ${f.mode === "quick" ? `
          <div class="section-label"><span>推荐顺序</span></div>
          <div class="chip-group" aria-label="推荐顺序">
            <button class="chip ${f.recentPolicy === "fresh" ? "active" : ""}" data-action="set-recent-policy" data-value="fresh"
              aria-pressed="${f.recentPolicy === "fresh"}">少重复</button>
            <button class="chip ${f.recentPolicy === "random" ? "active" : ""}" data-action="set-recent-policy" data-value="random"
              aria-pressed="${f.recentPolicy === "random"}">纯随机</button>
            <button class="chip ${f.recentPolicy === "taste" ? "active" : ""}" data-action="set-recent-policy" data-value="taste"
              aria-pressed="${f.recentPolicy === "taste"}">按口味推荐</button>
          </div>
          ${f.recentPolicy === "taste" ? `
            <div class="chip-group taste-modes" aria-label="推荐档位">${Object.entries(window.EatTaste.TASTE_MODES).map(([id, mode]) =>
              `<button type="button" class="chip ${f.tasteMode === id ? "active" : ""}" data-action="set-taste-mode" data-value="${id}"
                aria-pressed="${f.tasteMode === id}">${mode.label}</button>`).join("")}</div>
            <p class="panel-sub taste-help">${tasteModeOf(f).hint}。参考你的餐后评分、常吃的菜和同桌自愿分享的口味倾向。最后开奖仍是等概率抽签。
              ${Object.keys(personalTaste()).length ? "" : '<button type="button" class="plain-action" data-action="open-taste-wall">先选几道常吃的菜 →</button>'}</p>` : ""}` : ""}
        </details>

        ${f.mode === "quick" ? `<div class="section-label">
          <span>每人放入几家</span>
          <span class="section-hint">支持 2–15 家自定义</span>
        </div>
        <div class="chip-group" style="margin-bottom: 18px; align-items: center;">
          ${[3, 4, 5]
            .map(
              (n) => `
              <button type="button" class="chip ${!state.customDealMode && f.dealCount === n ? "active" : ""}"
                      data-action="set-deal-count" data-val="${n}">${n} 家</button>`
            )
            .join("")}
          ${state.customDealMode || ![3, 4, 5].includes(f.dealCount)
            ? `<div class="deal-stepper" role="group" aria-label="自定义确认家数">
                 <button type="button" class="deal-step-btn" data-action="step-deal-count" data-step="-1" ${f.dealCount <= 2 ? "disabled" : ""} aria-label="减少一家">−</button>
                 <input id="custom-deal-input" class="deal-step-input" type="number" min="2" max="15" value="${f.dealCount}" aria-label="确认家数">
                 <span class="deal-step-unit">家</span>
                 <button type="button" class="deal-step-btn" data-action="step-deal-count" data-step="1" ${f.dealCount >= 15 ? "disabled" : ""} aria-label="增加一家">＋</button>
               </div>`
            : `<button type="button" class="chip" data-action="enable-custom-deal">自定义…</button>`}
        </div>` : ""}

        <div class="create-footer">
          <div>
            <span data-candidate-note>${previewPoolCount === 0 ? "没有符合条件的餐厅"
              : f.mode === "quick" && previewPoolCount < f.dealCount ? `最多可放 ${previewPoolCount} 家`
                : f.maxBudget ? "价格待核的店未计入" : ""}</span>
            <div class="secondary-links-row">
              <button type="button" class="plain-action" data-action="focus-join">有四位邀请码？进房 →</button>
              <button type="button" class="plain-action" data-action="open-modal" data-modal="db">浏览餐厅库 (${state.restaurants.length})</button>
            </div>
          </div>
          <button class="btn btn-primary cta-launch" data-action="create-room" ${previewPoolCount === 0 ? "disabled" : ""}>建房开选</button>
        </div>
        </div>
      </section>

      <aside class="home-sidebar">
        ${(() => {
          const summary = visitSummary();
          return `<button class="library-note meals-note" data-action="open-modal" data-modal="meals">
            <div class="meals-note-head">
              <strong>餐后反馈 · 口味手账</strong>
              ${summary.pending.length ? `<span class="pending-pill">${summary.pending.length} 待评</span>` : ""}
            </div>
            <span>${summary.ratedCount
              ? `已记 ${summary.ratedCount} 顿 · 均分 ${summary.avgRating}★ · 红榜 ${summary.favoriteIds.size} 家`
              : "记录吃过的菜品红黑榜，自动生成你的口味画像"}</span>
          </button>`;
        })()}
        ${(() => {
          if (!tasteWallTiles().length) return "";
          const seeds = state.profile.seedCategories || [];
          return `<button class="library-note taste-wall-note" data-action="open-taste-wall">
            <strong>${seeds.length ? "常吃的菜" : "选几道常吃的菜"}</strong>
            <span>${seeds.length ? `已选 ${seeds.length} 类 · 点击修改` : "30 秒完成，让「按口味推荐」更懂你"}</span>
          </button>`;
        })()}
        <section class="panel window-card join-note">
          <div class="window-bar"><h2>加入饭局</h2><span class="window-meta">ROOM</span></div>
          <div class="window-body">
            <label for="join-code-input">四位邀请码</label>
            <input id="join-code-input" class="input-box" type="text" autocapitalize="none" spellcheck="false"
                   inputmode="numeric" maxlength="16" placeholder="输入房主的四位邀请码" />
            <button class="btn btn-secondary" data-action="join-room">进入房间</button>
          </div>
        </section>
        <button class="library-note" data-action="open-modal" data-modal="db">
          <span>餐厅库</span><small>${state.restaurants.length} 家 · 查看和编辑</small>
        </button>
      </aside>
      </div>
    `;
  }

  function renderRoomScreen() {
    const r = state.room;
    if (pickRound(r) && !state.boxHandoff) {
      if (ensurePicker(r)) return renderShortlist(r);
      state.shortlist = null;
      return renderVotingView(r);
    }
    if (state.shortlist) return renderShortlist(r);
    if (r.status === "lobby") return renderLobbyView(r);
    if (state.boxHandoff) return renderBallotProgress(state.boxHandoff, true);
    if (r.status === "voting" || r.status === SECOND_ROUND) return renderVotingView(r);
    if (r.status === "screening") return renderCatalogBallot(r);
    if (r.status === "revealed" && state.draw) return renderDraw(r);
    return renderRevealedView(r);
  }

  function renderLobbyView(r) {
    const members = Object.values(r.participants || {});
    const shareUrl = location.origin + location.pathname + "#room=" + r.room_code;
    const inviteCode = Date.parse(r.invite_expires_at) > Date.now() ? r.invite_code : null;
    const displayedCode = inviteCode || r.room_code;
    const eligibleCount = filterEligibleRestaurants(r).length;
    const target = shortlistTarget(r);
    const full = r.filters?.mode === "full";

    return `
      <div class="panel window-card">
        <div class="window-bar"><h2>饭局候场大厅</h2><span class="window-meta">ROUND ${String(r.round).padStart(2, "0")}</span></div>
        <div class="window-body">
        <div class="room-code-hero">
          <div class="eyebrow">${displayedCode.length === 4 ? "四位邀请码" : "饭局房间号"}</div>
          <div class="room-code-num ${displayedCode.length > 4 ? "cloud-room-code" : ""}">${escapeHtml(displayedCode)}</div>
          <button class="icon-pill" data-action="copy-share-link" data-url="${escapeHtml(shareUrl)}">
            复制邀请链接
          </button>
        </div>

        <div class="section-label">
          <span>已进房同学 · ${members.length} 人</span>
          <button class="icon-pill" data-action="open-modal" data-modal="profile">改我的昵称/忌口</button>
        </div>
        <div class="member-grid">
          ${members
            .map(
              (m) => `
              <span class="member-pill">
                ${escapeHtml(m.avatar)} ${escapeHtml(m.name)}
                ${m.dietary && m.dietary.length ? `<small>(${m.dietary.length}项忌口)</small>` : ""}
              </span>`
            )
            .join("")}
        </div>

        <p class="panel-sub" style="margin:12px 0 16px;">
          ${eligibleCount} 家符合区域、预算和忌口。${full ? (usesTwoRounds(r) ? "先各自选想吃的，再一起筛公共箱。" : "每人过一遍，给餐厅标记保留、排除或随便。")
            : picksFirst(r) ? (members.length === 1
              ? `现在只有你一个人：选 ${Math.min(target, eligibleCount)} 家，选完直接抽签。有人加入就会多一轮一起筛公共箱。`
              : `第一轮每人最多放 ${Math.min(target, eligibleCount)} 家进公共箱，第二轮一起筛公共箱，最后抽签。`)
            : eligibleCount < target ? `候选不足 ${target} 家，可返回首页放宽筛选。` : `房主确认 ${target} 家后，全员开始第一轮选择。`}
        </p>

        ${r.host_id === state.profile.uid
          ? `<button class="btn btn-primary" data-action="${full ? "start-full-screening" : picksFirst(r) ? "start-picking" : "start-shortlist"}"
                     ${eligibleCount < (full || picksFirst(r) ? 1 : target) ? "disabled" : ""}>
               ${full ? `开始完整筛选 · ${eligibleCount} 家` : picksFirst(r) ? "开始第一轮" : "筛选候选餐厅"}
             </button>`
          : `<p class="panel-sub">${full ? "等待房主开始完整筛选" : picksFirst(r) ? "等待房主开始第一轮" : "等待房主确认候选餐厅"}</p>`}

        ${
          !sync.isCloudMode()
            ? `<button class="btn btn-secondary" style="margin-top:10px;" data-action="sim-bot">
                 🧪 本地演示：模拟一位课友进房
               </button>`
            : ""
        }

        <button class="btn btn-secondary" style="margin-top:10px;" data-action="leave-room">退出房间</button>
        </div>
      </div>
    `;
  }

  function renderRoomStageHeader(room, title) {
    const members = Object.values(room.participants || {});
    const inviteCode = Date.parse(room.invite_expires_at) > Date.now() ? room.invite_code : null;
    const codeText = (inviteCode || room.room_code || "").slice(0, 8);
    const submittedOthers = members.filter((m) => m.uid !== state.profile.uid && receiptFor(room, m.uid));
    return `
      <header class="room-stage-bar">
        <div class="room-stage-left">
          <button type="button" class="stage-back-btn" data-action="go-home" aria-label="返回首页">←</button>
          <div class="room-stage-titles">
            <h2>${escapeHtml(title)}</h2>
            <p>房间 ${escapeHtml(codeText)} · ${members.length} 人在选</p>
          </div>
        </div>
        <div class="room-stage-badges">
          ${submittedOthers.slice(0, 3).map((m) => `<span class="submitted-pill">${escapeHtml(m.avatar)} ${escapeHtml(m.name)} 已交</span>`).join("")}
          ${!sync.isCloudMode() && BALLOT_STAGES.has(room.status)
            ? `<button type="button" class="plain-action" style="margin:0;" data-action="sim-bot">+ 模拟课友</button>` : ""}
        </div>
      </header>`;
  }

  function renderMyPicksSection(ids, { target = 0, earlySubmitHtml = "" } = {}) {
    const totalSlots = target > 0 ? target : ids.length;
    return `
      <section class="my-picks-card" aria-label="我放入的">
        <div class="my-picks-head">
          <h3>我放入的</h3>
          <small>仅自己可见 · ${ids.length}${target > 0 ? ` / ${target}` : ""} 家</small>
        </div>
        ${totalSlots > 0 ? `<ol class="kept-notes candidate-slots" style="margin:0;">
          ${Array.from({ length: totalSlots }, (_, index) => {
            const rid = ids[index];
            return `<li class="${rid ? "" : "vacant"}"><span>${String(index + 1).padStart(2, "0")}</span>${escapeHtml(getRestaurantById(rid)?.nameZh || "空位")}</li>`;
          }).join("")}
        </ol>` : `<p class="panel-sub" style="margin:0;">还没放入餐厅，点上方「放进签箱」或右滑卡片即可投递。</p>`}
        ${earlySubmitHtml}
      </section>`;
  }

  function renderShortlist(room) {
    const { target, kept, next, upcoming, eligibleCount } = getShortlist(room);
    const draft = state.shortlist;
    const ready = kept.length === target;
    const restaurant = getRestaurantById(next);
    if (!ready) primeCandidatePhotos(upcoming.slice(1));

    const pick = Boolean(draft.pick);
    const stageTitle = pick
      ? (Object.keys(room.participants || {}).length === 1 ? `挑 ${target} 家 · 选完开箱` : "第一轮 · 挑想吃的")
      : "筛选候选餐厅";
    const stampLabel = pick ? "放进签箱" : "加入候选";
    const keepBtnLabel = pick ? "放进签箱" : "加入候选";

    return `
      ${renderRoomStageHeader(room, stageTitle)}
      ${pick ? renderBallotProgress(room, false, false, kept.length) : ""}
      <section class="panel shortlist-window${pick ? " pick-window" : ""}">
        <div class="window-bar">
          <h2><span class="win-dots"><i></i><i></i><i></i></span><span class="zh-win-title">${escapeHtml(stageTitle)}</span></h2>
          <span class="window-meta"><b data-tick="kept-count">${String(kept.length).padStart(2, "0")}</b>/${String(target).padStart(2, "0")}</span>
        </div>
        <div class="window-body">
          <div class="quick-header" style="margin-bottom:8px;">
            <span class="quick-policy">${room.filters?.recentPolicy === "random" ? "纯随机顺序"
              : room.filters?.recentPolicy === "taste"
                ? `${tasteModeOf(room.filters).label}推荐 · ${draft.tasteCount ? `参考 ${draft.tasteCount} 人口味` : "暂无口味数据"}`
                : "优先没看过的"} · 共 ${eligibleCount} 家</span>
            ${draft.decisions.length ? `<button class="plain-action" style="margin:0;" data-action="undo-shortlist" ${draft.publishing ? "disabled" : ""}>撤回上一步</button>` : ""}
          </div>
          ${ready ? `
            <button class="btn btn-primary cta-launch" data-action="publish-shortlist" ${draft.publishing ? "disabled" : ""}>
              ${pick ? (draft.publishing ? "正在封入公共箱…" : `把 ${kept.length} 家放进签箱`) : draft.publishing ? "正在开启盲投…" : "开始盲投"}
            </button>
          ` : restaurant ? `
            <p class="gesture-hint"><span>← 左滑否决</span><span>右滑${stampLabel} →</span></p>
            <div class="swipe-stage ${kept.length + 1 < target ? "has-deck" : ""}">
              <div class="swipe-card-wrapper ${draft.motion ? "card-enter " + draft.motion : ""}" data-gesture="shortlist" data-id="${escapeHtml(next)}">
                <div class="swipe-stamp pass" aria-hidden="true">否决</div>
                <div class="swipe-stamp like" aria-hidden="true">${stampLabel}</div>
                ${renderRestaurantCardInner(restaurant, "", true)}
              </div>
            </div>
            <div class="btn-row shortlist-actions">
              <button class="btn btn-secondary" data-action="skip-candidate" data-id="${escapeHtml(next)}">否决 <kbd>←</kbd></button>
              <button class="btn btn-primary" data-action="keep-candidate" data-id="${escapeHtml(next)}">${keepBtnLabel} <kbd>→</kbd></button>
            </div>
          ` : `
            <p class="shortlist-empty">${pick ? (kept.length ? `全部看完了，你选了 ${kept.length} 家。` : "全部看完了，还没放入餐厅。可以重新看否决的店。")
              : eligibleCount < target
              ? `目前只有 ${eligibleCount} 家符合条件。可返回房间更新忌口，或回首页放宽筛选。`
              : "这一批已看完。可以重新查看刚才否决的餐厅。"}</p>
            ${pick && kept.length ? `<button class="btn btn-primary cta-launch" data-action="publish-shortlist" ${draft.publishing ? "disabled" : ""}>把 ${kept.length} 家放进签箱</button>` : ""}
            ${pick || eligibleCount >= target ? '<button class="btn btn-secondary" style="margin-top:8px;" data-action="review-skipped">重新查看否决的餐厅</button>' : ""}
          `}
          ${renderMyPicksSection(kept, {
            target,
            earlySubmitHtml: !ready && pick && kept.length
              ? `<button class="plain-action pick-early" data-action="publish-shortlist" ${draft.publishing ? "disabled" : ""}>就这些，先放 ${kept.length} 家 →</button>`
              : (!pick ? `<button class="plain-action" data-action="cancel-shortlist" ${draft.publishing ? "disabled" : ""}>返回房间大厅</button>` : "")
          })}
        </div>
      </section>
    `;
  }

  const DEPOSIT_CARD_LIMIT = 5;
  const DEPOSIT_CARD_STEP = 74;
  const DEPOSIT_TRAVEL = 680;

  function selectedTicketIds(room, ballot) {
    if (!ballot) return [];
    return Object.keys(ballot).filter((id) => ballot[id] === "like" || (!usesTwoRounds(room) && ballot[id] === "meh"));
  }

  function recordLocalBallot(room, uid, ballot) {
    const submissions = room.submissions ||= {};
    const serial = Math.max(0, ...Object.values(submissions).map((entry) => entry.serial)) + 1;
    const before = room.votes[uid];
    room.votes[uid] = ballot;
    if (!submissions[uid] || JSON.stringify(before) !== JSON.stringify(ballot)) {
      submissions[uid] = { serial, count: selectedTicketIds(room, ballot).length };
    }
  }

  function receiptFor(room, uid) {
    const ballot = room.votes?.[uid];
    if (!ballot) return null;
    const count = Object.keys(ballot).length ? selectedTicketIds(room, ballot).length : null;
    return room.submissions?.[uid] || { count, serial: 0 };
  }

  function queueDeposits(room, before) {
    const members = Object.values(room.participants || {});
    const arrivals = members.flatMap((member) => {
      const receipt = receiptFor(room, member.uid);
      const old = before && receiptFor(before, member.uid);
      if (!receipt || (old && old.serial === receipt.serial)) return [];
      const own = member.uid === state.profile.uid;
      const ids = own ? selectedTicketIds(room, room.votes[member.uid]) : [];
      return [{ ...receipt, member, own, ids, edited: Boolean(old) }];
    }).sort((a, b) => a.serial - b.serial);

    if (!arrivals.length) return [];
    const now = performance.now();
    state.depositMotions = state.depositMotions.filter((motion) => motion.end > now);
    const latest = state.depositMotions.findLast((motion) => motion.round === room.round);
    let start = Math.max(now, (latest?.start ?? now - 250) + 250);
    const gap = Math.min(770, 3300 / Math.max(1, arrivals.length - 1));
    const messages = [];
    for (const arrival of arrivals) {
      const n = Math.min(DEPOSIT_CARD_LIMIT, arrival.count ?? 1);
      state.depositMotions.push({ ...arrival, round: room.round, n, start, end: start + DEPOSIT_TRAVEL + n * DEPOSIT_CARD_STEP });
      start += gap;
      if (!arrival.own) messages.push(arrival.member.name);
    }
    return messages;
  }

  // 每张签落进箱口时，箱子轻轻一沉、盖子一弹，签像真的被吞进去。
  function scheduleBoxBumps() {
    const now = performance.now();
    state.depositMotions.forEach((motion) => {
      if (motion.bumped || motion.end <= now) return;
      motion.bumped = true;
      for (let i = 0; i < motion.n; i++) {
        const at = motion.start + (i + 1) * DEPOSIT_CARD_STEP + 530 - now;
        if (at < 0) continue;
        setTimeout(() => {
          const box = document.querySelector("#main-view .qianxiang-mascot, #main-view .deposit-box");
          if (!box || reducedMotion()) return;
          box.animate([
            { transform: "none" },
            { transform: "translateY(3px) scale(1.14, .86)", offset: 0.35 },
            { transform: "translateY(-1px) scale(.94, 1.08)", offset: 0.7 },
            { transform: "none" }
          ], { duration: 360, easing: "ease-out", composite: "add" });
          box.querySelector(".mascot-lid, .deposit-box-lid")?.animate([
            { transform: "none" },
            { transform: "translateY(-5px) rotate(-18deg)", offset: 0.3 },
            { transform: "translateY(1px)", offset: 0.65 },
            { transform: "none" }
          ], { duration: 380, easing: "cubic-bezier(0.34, 1.4, 0.64, 1)", composite: "add" });
        }, at);
      }
    });
  }

  function depositMotionMarkup(room) {
    const now = performance.now();
    return state.depositMotions.filter((motion) => motion.round === room.round && motion.end > now).map((motion) => {
      const name = escapeHtml(motion.own ? "你" : motion.member.name);
      const avatar = escapeHtml(motion.member.avatar);
      const delay = motion.start - now;
      const label = motion.count === null ? "放入候选签" : motion.count === 0
        ? "提交了选择" : `${motion.edited ? "更新" : "放入"} ${motion.count} ${pickRound(room) ? "家" : "支签"}`;
      return `<div class="deposit-batch" aria-hidden="true">
        <span class="deposit-note" style="--flight-delay:${delay}ms">${avatar} ${name} ${label}</span>
        ${Array.from({ length: motion.n }, (_, i) => {
          const last = i === motion.n - 1 && motion.count > DEPOSIT_CARD_LIMIT;
          const dish = motion.ids[i] ? escapeHtml(drawName(motion.ids[i])) : "";
          const text = last ? "+" + (motion.count - i) : dish || "✦";
          return `<span class="deposit-fly-ticket ${dish && !last ? "face-up" : ""}"
            style="--flight-delay:${delay + (i + 1) * DEPOSIT_CARD_STEP}ms;--toss-offset:${(i - (motion.n - 1) / 2) * 20}px;--tilt:${(i % 2 === 0 ? -1 : 1) * (6 + i * 2)}deg">${text}</span>`;
        }).join("")}
      </div>`;
    }).join("");
  }

  function waitingMembers(room) {
    const pending = Object.values(room.participants).filter((member) => !receiptFor(room, member.uid));
    return pending.length ? "等待 " + pending.map((member) => member.uid === state.profile.uid ? "你" : member.name).join("、")
      : "全员已交签";
  }

  function ballotProgressContent(room, packing = false, replaying = false, draftKeepCount = null) {
    const members = Object.values(room.participants).map((member) => ({ ...member, receipt: receiptFor(room, member.uid) }));
    const seats = packing ? members.filter((member) => member.receipt) : members;
    if (replaying) {
      const started = new Set(state.depositMotions.filter((motion) => motion.start <= performance.now()).map((motion) => motion.member.uid));
      seats.forEach((member) => {
        if (!started.has(member.uid)) member.receipt = null;
      });
    }
    const received = seats.filter((member) => member.receipt);
    const pending = seats.filter((member) => !member.receipt);
    const submittedTickets = received.reduce((sum, member) => sum + (member.receipt.count ?? 0), 0);
    const myDraftCount = draftKeepCount != null
      ? draftKeepCount
      : (!receiptFor(room, state.profile.uid) ? selectedTicketIds(room, state.draftVotes).length : 0);
    const displayCount = submittedTickets + myDraftCount;
    const myReceipt = received.find((member) => member.uid === state.profile.uid);
    const mine = myReceipt && selectedTicketIds(room, room.votes[state.profile.uid]);
    const hostTools = !packing && !replaying && room.host_id === state.profile.uid
      && BALLOT_STAGES.has(room.status) && pending.length > 0 && Boolean(myReceipt);
    const unit = pickRound(room) ? "家入箱" : "张签";

    return `
      <div class="qianxiang-bar">
        <span class="qianxiang-bar-title" id="deposit-title">
          <span class="qianxiang-dots" aria-hidden="true"><i></i><i></i></span>
          QIANXIANG.EXE · 公共签箱
        </span>
        <span class="deposit-counter" role="status" aria-label="已提交 ${received.length} 人，共 ${seats.length} 人">
          <span data-tick="received-count">${received.length}</span>/${seats.length} 已交
        </span>
      </div>
      <div class="qianxiang-body">
        <div class="qianxiang-mascot-slot">
          <span class="qianxiang-mascot box ${packing ? "mascot-shake" : ""}" data-mascot-live>
            ${window.EatMascot.renderSvg({ face: packing ? "wow" : state.mascot.face, size: 62, showTicket: displayCount > 0 })}
            ${state.mascot.say ? `<span class="mascot-bubble">${escapeHtml(state.mascot.say)}</span>` : ""}
          </span>
          <span class="qianxiang-flip">
            <b data-tick="box-ticket-count">${displayCount}</b>
            <small>${unit}</small>
          </span>
          ${state.qianxiangToast ? `<span class="qianxiang-toast">${escapeHtml(state.qianxiangToast)}</span>` : ""}
        </div>
        <div class="qianxiang-meta">
          <ul class="qianxiang-roster${hostTools ? "" : " is-compact"}">
            ${seats.map((member) => {
              const own = member.uid === state.profile.uid;
              const receipt = member.receipt;
              const label = !receipt ? "在选…" : receipt.count === null ? "已交"
                : `${receipt.count}${pickRound(room) ? "家" : "签"}`;
              const kick = hostTools && !receipt && !own
                ? `<button type="button" class="deposit-kick" data-action="kick-member" data-uid="${escapeHtml(member.uid)}"
                    aria-label="把 ${escapeHtml(member.name)} 移出房间">移出</button>` : "";
              return `<li class="${receipt ? "has-receipt" : ""}">
                <span aria-hidden="true">${escapeHtml(member.avatar)}</span>
                <span>${escapeHtml(member.name)}${own ? "(你)" : ""} · ${label}</span>
                ${kick}
              </li>`;
            }).join("")}
          </ul>
          <p class="deposit-wait" style="margin:0;" role="status">${pending.length
            ? `等待 ${pending.map((member) => escapeHtml(member.uid === state.profile.uid ? "你" : member.name)).join("、")} 投完`
            : "全员已交齐，准备合箱开抽！"}</p>
          ${hostTools ? `<div class="deposit-host-tools" style="margin-top:4px;">
            <button type="button" class="plain-action" style="margin:0;" data-action="force-advance" ${received.length ? "" : "disabled"}>
              不等了，按已交的直接开箱 →</button>
            <small>${received.length ? "（未交成员视为弃权）" : "（至少 1 人交签后可用）"}</small>
          </div>` : ""}
          ${mine?.length ? `<details class="deposit-own"><summary>我已交的 ${mine.length} 家</summary><ul>
            ${mine.map((id) => `<li>${escapeHtml(drawName(id))}</li>`).join("")}</ul></details>` : ""}
        </div>
        <div class="deposit-flights" aria-hidden="true">${depositMotionMarkup(room)}</div>
      </div>`;
  }

  function renderBallotProgress(room, packing = false, replaying = false, draftKeepCount = null) {
    return `<section class="deposit-panel qianxiang-window" id="ballot-progress" aria-labelledby="deposit-title">${ballotProgressContent(room, packing, replaying, draftKeepCount)}</section>`;
  }

  function renderVoteWaiting(room) {
    const second = room.status === SECOND_ROUND;
    const title = usesTwoRounds(room) ? `${second ? "第二" : "第一"}轮已提交`
      : room.status === "screening" ? "初筛已提交" : "投票已提交";
    const next = usesTwoRounds(room) && !second
      ? "等大家都交齐，有人想吃且没人否决的店会进公共箱，重复的只算一家。"
      : "等所有人提交，开箱会自动开始。";
    return `
      <section class="panel waiting-panel">
        <h3 class="panel-title">${title}</h3>
        <p class="panel-sub">${next}</p>
        ${!sync.isCloudMode() ? '<button class="btn btn-primary" data-action="sim-bot">让模拟课友提交</button>' : ""}
        <div class="btn-row">
          <button class="btn btn-secondary" data-action="edit-my-votes">修改我的选择</button>
          <button class="btn btn-secondary" data-action="leave-room">退出房间</button>
        </div>
      </section>`;
  }

  function renderCatalogBallot(room, toolbar = "") {
    const progress = renderBallotProgress(room);
    const second = room.status === SECOND_ROUND;
    const labels = ballotLabels(room);
    if (room.votes?.[state.profile.uid] && !state.editingVotesAfterSubmit) return progress + renderVoteWaiting(room);

    return `${progress}${toolbar}
      <section class="panel catalog-window">
        <div class="window-bar"><h3>查看 ${room.candidate_ids.length} 家餐厅</h3></div>
        <div class="window-body">
          <p class="panel-sub">${second ? sharedBoxInstructions(room)
            : usesTwoRounds(room) ? "标完自动提交。有人想吃且没人否决的餐厅会进公共箱。"
            : "标完会自动提交。所有人提交后，没人排除的餐厅会全部进箱。"}</p>
          <div class="catalog-list">
            ${room.candidate_ids.map((id, index) => {
              const restaurant = getRestaurantById(id);
              const selected = state.draftVotes[id];
              const name = drawName(id);
              const photo = restaurant?.signatureDishes?.find((dish) => dish.photo?.url)?.photo;
              return `<div class="catalog-row" id="vote-row-${escapeHtml(id)}" data-mark="${selected || ""}">
                <div class="catalog-row-main">
                  ${photo ? `<img class="dish-img review-photo" src="${escapeHtml(photo.url)}" alt="" loading="${index < 2 ? "eager" : "lazy"}" decoding="async" draggable="false">` : ""}
                  <div class="catalog-label">
                    <h4>${escapeHtml(name)}</h4>
                    ${restaurant ? `<p>${escapeHtml(restaurant.area)} · ${compactPrice(restaurant)}</p>` : ""}
                  </div>
                  <div class="catalog-choices ${second ? "two-choices" : ""}" role="group" aria-label="${escapeHtml(name)}">
                    <button class="list-vote-btn" data-action="list-vote" data-id="${escapeHtml(id)}" data-choice="pass"
                      aria-pressed="${selected === "pass"}">${labels.pass}</button>
                    ${second ? "" : renderMehControl(id, selected === "meh")}
                    <button class="list-vote-btn" data-action="list-vote" data-id="${escapeHtml(id)}" data-choice="like"
                      aria-pressed="${selected === "like"}">${labels.like}</button>
                  </div>
                </div>
                ${renderBallotDetails(restaurant)}
              </div>`;
            }).join("")}
          </div>
        </div>
        <div class="ballot-dock">
          <div><span data-ballot-count aria-live="polite">${ballotCountText(room)}</span>
            <progress data-ballot-progress value="${countMarked(room)}" max="${room.candidate_ids.length}" aria-label="餐厅标记进度"></progress>
            <small class="ballot-dock-wait" data-waiting-members>${escapeHtml(waitingMembers(room))}</small></div>
          <button class="plain-action" data-action="next-unmarked">跳到下一家未标记</button>
          <button class="btn btn-primary" data-action="submit-votes" data-auto-submit ${canSubmitBallot(room) ? "" : "hidden disabled"}>${ballotButtonText(room)}</button>
        </div>
      </section>`;
  }

  function renderBallotDetails(restaurant) {
    return restaurant ? `<details class="catalog-details" data-details-id="${escapeHtml(restaurant.id)}">
      <summary>菜单与菜图</summary><div></div></details>` : "";
  }

  function countMarked(room) {
    return room.candidate_ids.filter((id) => validBallotChoice(room, state.draftVotes[id])).length;
  }

  function canSubmitBallot(room) {
    return !state.savingBallot && countMarked(room) === room.candidate_ids.length;
  }

  function ballotCountText(room) {
    return `已标记 ${countMarked(room)} / ${room.candidate_ids.length} 家`;
  }

  function ballotButtonText(room) {
    if (state.savingBallot) return "正在提交…";
    if (usesTwoRounds(room)) return room.status === SECOND_ROUND ? "提交第二轮" : "提交第一轮";
    return room.status === "screening" ? "提交初筛" : "提交投票";
  }

  function updateBallotControls() {
    const room = state.room;
    if (!room || !BALLOT_STAGES.has(room.status)) return;
    document.querySelectorAll("[data-ballot-count]").forEach((element) => {
      element.textContent = ballotCountText(room);
    });
    document.querySelectorAll("[data-ballot-progress]").forEach((element) => {
      element.value = countMarked(room);
    });
    document.querySelectorAll('[data-action="submit-votes"]').forEach((element) => {
      const ready = canSubmitBallot(room);
      element.disabled = !ready;
      if (element.hasAttribute("data-auto-submit")) element.hidden = !ready && !state.savingBallot;
      element.textContent = ballotButtonText(room);
    });
  }

  function mehScale(presses = state.mehPresses) {
    return 2 ** -presses;
  }

  function shrinkMeh() {
    state.mehPresses += 1;
    document.getElementById("main-view")?.style.setProperty("--meh-scale", mehScale());
  }

  function renderMehControl(id, selected) {
    return `<button type="button" class="list-vote-btn meh-btn" data-action="list-vote" data-id="${escapeHtml(id)}"
        data-choice="meh" aria-label="随便" aria-pressed="${selected}"><span class="meh-face" aria-hidden="true">随便</span></button>`;
  }

  function updateVoteRow(id, vote) {
    const row = document.getElementById("vote-row-" + id);
    if (!row) return;
    row.dataset.mark = vote;
    row.querySelectorAll(".list-vote-btn").forEach((button) => {
      const choice = button.dataset.choice;
      button.setAttribute("aria-pressed", String(choice === vote));
      button.classList.toggle("selected-like", choice === vote && vote === "like");
      button.classList.toggle("selected-pass", choice === vote && vote === "pass");
    });
    const card = row.querySelector(".rest-card");
    card?.classList.toggle("vote-like", vote === "like");
    card?.classList.toggle("vote-pass", vote === "pass");
    card?.classList.toggle("vote-meh", vote === "meh");
  }

  function markBallot(id, choice) {
    const room = state.room;
    if (!room?.candidate_ids.includes(id) || state.savingBallot) return;
    if (!validBallotChoice(room, choice)) return;
    state.draftVotes[id] = choice;
    if (choice === "meh") shrinkMeh();
    updateVoteRow(id, choice);
    saveBallotDraft();
    updateBallotControls();
    if (!state.editingVotesAfterSubmit && canSubmitBallot(room)) void submitMyVotes();
  }

  function sharedBoxInstructions(room) {
    return `公共箱共 ${room.candidate_ids.length} 家。一票否决，当局直接出局。其余餐厅每被保留一次，就放一支签。`;
  }

  function renderVotingView(r) {
    const second = r.status === SECOND_ROUND;
    const labels = ballotLabels(r);
    const stageTitle = second ? "第二轮 · 筛公共箱" : usesTwoRounds(r) ? "第一轮 · 挑想吃的" : "逐家盲投 · 放进签箱";
    const instructions = second ? `<p class="ballot-instructions">${sharedBoxInstructions(r)}</p>`
      : usesTwoRounds(r) ? '<p class="ballot-instructions">点「放进签箱」或右滑卡片投进公共箱，全员交齐后一起筛。</p>' : "";
    const cids = r.candidate_ids || [];
    const stageBar = renderRoomStageHeader(r, stageTitle);
    const progressHeader = stageBar + renderBallotProgress(r);
    if (r.votes?.[state.profile.uid] && !state.editingVotesAfterSubmit) return progressHeader + renderVoteWaiting(r);

    const myKeptIds = selectedTicketIds(r, state.draftVotes);
    const likeStampLabel = second ? labels.like : "放进签箱";
    const likeBtnLabel = second ? labels.like : "放进签箱";

    const toolbar = `
      <div class="view-toolbar">
        <div class="segmented">
          <button type="button" class="${state.voteViewMode === "swipe" ? "active" : ""}" data-action="set-view-mode" data-mode="swipe">逐家查看</button>
          <button type="button" class="${state.voteViewMode === "list" ? "active" : ""}" data-action="set-view-mode" data-mode="list">一页对比 (${cids.length})</button>
        </div>
        <span class="view-count" data-ballot-count>
          ${ballotCountText(r)}
        </span>
      </div>
    `;

    if (state.voteViewMode === "list") {
      if (second && r.filters?.mode === "full") return stageBar + renderCatalogBallot(r, toolbar);
      const listCards = cids
        .map((cid, index) => {
          const rest = getRestaurantById(cid);
          const v = state.draftVotes[cid];
          const footer = `
            <div class="list-vote-bar ${second ? "two-choices" : ""}">
              <button type="button" class="list-vote-btn ${v === "pass" ? "selected-pass" : ""}"
                      data-action="list-vote" data-id="${cid}" data-choice="pass" aria-pressed="${v === "pass"}">${labels.pass}</button>
              ${second ? "" : renderMehControl(cid, v === "meh")}
              <button type="button" class="list-vote-btn ${v === "like" ? "selected-like" : ""}"
                      data-action="list-vote" data-id="${cid}" data-choice="like" aria-pressed="${v === "like"}">${likeBtnLabel}</button>
            </div>`;
          return `<div class="comparison-card" id="vote-row-${escapeHtml(cid)}">${renderRestaurantCardInner(rest, footer, index === 0)}</div>`;
        })
        .join("");

      return `
        ${progressHeader}
        ${toolbar}
        ${instructions}
        ${listCards}
        ${renderMyPicksSection(myKeptIds)}
        <div class="ballot-dock"><span data-ballot-count>${ballotCountText(r)}</span>
          <button class="btn btn-primary cta-launch" data-action="submit-votes" data-auto-submit ${canSubmitBallot(r) ? "" : "hidden disabled"}>${ballotButtonText(r)}</button>
        </div>
      `;
    }

    if (state.swipeIndex >= cids.length) {
      return `
        ${progressHeader}
        ${toolbar}
        <div class="panel ballot-queue">
          <h3 class="panel-title">已标完 ${cids.length} 家</h3>
          <div class="btn-row">
            <button class="btn btn-secondary" type="button" data-action="restart-swipe">重新逐家查看</button>
            <button class="btn btn-primary cta-launch" data-action="submit-votes" ${canSubmitBallot(r) ? "" : "disabled"}>${ballotButtonText(r)}</button>
          </div>
        </div>
        ${renderMyPicksSection(myKeptIds)}
      `;
    }

    const currentRest = getRestaurantById(cids[state.swipeIndex]);
    const nextIds = cids.filter((id, index) => index !== state.swipeIndex && !state.draftVotes[id]).slice(0, 2);
    primeCandidatePhotos(nextIds);
    return `
      ${progressHeader}
      ${toolbar}
      ${instructions}
      <p class="gesture-hint"><span>← 左滑${labels.pass}</span>${!second && !usesTwoRounds(r) ? "<span>「随便」也算一票</span>" : ""}<span>右滑${likeStampLabel} →</span></p>
      <div class="swipe-stage ${nextIds.length ? "has-deck" : ""}">
        <div data-gesture="vote" class="swipe-card-wrapper ${state.swipeMotion ? "card-enter " + state.swipeMotion : ""}">
          <div class="swipe-stamp like" aria-hidden="true">${likeStampLabel}</div>
          ${second ? "" : '<div class="swipe-stamp meh" aria-hidden="true">🤷 随便</div>'}
          <div class="swipe-stamp pass" aria-hidden="true">${labels.pass}</div>
          ${renderRestaurantCardInner(currentRest, "", true)}
        </div>
      </div>
      <div class="swipe-controls ${second ? "two-choices" : ""}">
        <button type="button" class="act-btn pass" data-action="swipe-choice" data-choice="pass">${labels.pass} <kbd>←</kbd></button>
        <button type="button" class="act-btn undo" data-action="swipe-undo" ${state.swipeHistory.length === 0 ? "disabled" : ""}>撤回</button>
        ${second ? "" : `<button type="button" class="act-btn meh meh-btn" data-action="swipe-choice" data-choice="meh" aria-label="随便">
          <span class="meh-face" aria-hidden="true">随便</span>
        </button>`}
        <button type="button" class="act-btn like" data-action="swipe-choice" data-choice="like">${likeBtnLabel} <kbd>→</kbd></button>
      </div>
      ${renderMyPicksSection(myKeptIds)}
    `;
  }

  // ============================================================
  // 开奖票券与音效
  // ============================================================
  let audioCtx = null;

  function ensureCaseAudio() {
    if (state.caseMuted) return null;
    try {
      const AudioCtor = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtor) return null;
      if (!audioCtx) audioCtx = new AudioCtor();
      if (audioCtx.state === "suspended") void audioCtx.resume();
      return audioCtx;
    } catch (_) {
      return null;
    }
  }

  function playCaseUnlock() {
    const ctx = ensureCaseAudio();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      [260, 390].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "square";
        osc.frequency.setValueAtTime(freq, now + i * 0.055);
        gain.gain.setValueAtTime(0.05, now + i * 0.055);
        gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.055 + 0.05);
        osc.connect(gain).connect(ctx.destination);
        osc.start(now + i * 0.055);
        osc.stop(now + i * 0.055 + 0.055);
      });
    } catch (_) {}
  }

  function playCaseTick(progress = 0) {
    const ctx = ensureCaseAudio();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      const baseFreq = 720 + progress * 260;
      osc.frequency.setValueAtTime(baseFreq, now);
      osc.frequency.exponentialRampToValueAtTime(240, now + 0.018);
      gain.gain.setValueAtTime(0.055, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.02);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.022);
    } catch (_) {}
  }

  function playCaseWin() {
    const ctx = ensureCaseAudio();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      [523.25, 659.25, 783.99, 1046.5].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(freq, now + idx * 0.065);
        gain.gain.setValueAtTime(0.075, now + idx * 0.065);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.065 + 0.28);
        osc.connect(gain).connect(ctx.destination);
        osc.start(now + idx * 0.065);
        osc.stop(now + idx * 0.065 + 0.3);
      });
    } catch (_) {}
  }

  function caseSessionKey(room) {
    return `ucl_eat_case_opened_${room.room_code}_${room.round}`;
  }

  function hasOpenedCase(room) {
    try { return sessionStorage.getItem(caseSessionKey(room)) === "1"; }
    catch (_) { return false; }
  }

  function markOpenedCase(room) {
    if (!room) return;
    try { sessionStorage.setItem(caseSessionKey(room), "1"); } catch (_) {}
  }

  function seededPrng(seedInput) {
    let a = (Number(seedInput) >>> 0) || 0x9e3779b9;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function drawPending(room) {
    return Boolean(room?.status === "revealed" && room.result?.drawAt && !room.result.winnerId);
  }

  function checkSharedDraw(room, draw) {
    const delay = Math.max(150, room.localDrawAt - performance.now() || 0);
    state.drawCheckTimer = setTimeout(async () => {
      if (state.draw !== draw) return;
      let next;
      try {
        next = await sync.fetchRoom(room.room_code);
      } catch (error) {
        if (state.draw !== draw) return;
        if (/尚未加入|没有该成员/.test(error.message)) {
          exitRoom("你已不在这个房间里。");
          return;
        }
        state.drawCheckTimer = setTimeout(() => checkSharedDraw(room, draw), 600);
        return;
      }
      if (state.draw !== draw) return;
      if (drawPending(next)) {
        checkSharedDraw(next, draw);
      } else {
        handleIncomingRoomState(next);
      }
    }, delay);
  }

  function prepareDraw(room, replayReceipts = false) {
    cancelDraw();
    const result = room?.result;
    if (!result || ["empty_shared_box", "nothing_kept"].includes(result.mode)) {
      triggerMascotExpr("sad", "箱子空空如也…", 2000);
      return;
    }
    if (drawPending(room)) {
      state.draw = { phase: "packing", pending: true };
      checkSharedDraw(room, state.draw);
      return;
    }
    if (replayReceipts) {
      state.depositMotions = [];
      queueDeposits(room);
    }
    const packed = Object.keys(room.votes || {}).length;
    if (!result.winnerId && packed === 0) return;
    const pool = drawPool(result);
    const proof = result.draw;
    const random = Boolean(proof && pool.length > 1 && proof.size === pool.length
      && pool[proof.slot - 1] === result.winnerId);
    const selected = random ? proof.slot - 1 : 0;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const reel = random ? buildReel(pool.length, selected, proof.ticket) : null;
    const jitterRng = seededPrng((proof?.ticket || 17) ^ 0x5f3759df);
    const offCenterRatio = random ? (jitterRng() * 2 - 1) * 0.24 : 0;
    const rollingAt = !replayReceipts && Number.isFinite(room.localDrawAt) ? room.localDrawAt + 650 : null;
    const synced = rollingAt !== null;
    if (reel) primeCandidatePhotos([...new Set(reel.slots.slice(REEL_FIRST - 2, REEL_FIRST + 3))].map((slot) => pool[slot]));
    state.draw = {
      pool: random ? pool : result.winnerId ? [result.winnerId] : [],
      selected,
      random,
      reduced,
      synced,
      rollingAt,
      revealAt: synced ? rollingAt + (random ? 5000 : 850) : null,
      reel,
      offCenterRatio,
      gold: isGoldTicketResult(result),
      phase: !synced && packed ? "packing" : "sealed",
      replaying: replayReceipts && !reduced && state.depositMotions.length > 0,
      packingUntil: reduced ? performance.now() + 300
        : Math.max(performance.now(), ...state.depositMotions.map((motion) => motion.end)) + 500,
      started: synced ? rollingAt - 450 : performance.now(),
      index: -1
    };
  }

  function stopDrawFrame() {
    if (state.drawFrame) cancelAnimationFrame(state.drawFrame);
    state.drawFrame = 0;
  }

  function cancelDraw() {
    stopDrawFrame();
    clearTimeout(state.drawCheckTimer);
    state.drawCheckTimer = 0;
    state.draw = null;
  }

  function drawName(id) {
    const restaurant = getRestaurantById(id);
    return restaurant?.nameZh || restaurant?.name || "餐厅资料暂缺";
  }

  function drawNumber(index) {
    return String(index + 1).padStart(2, "0");
  }

  // 第二轮按签抽：抽签池是每一张签；其他模式每家一张。
  function drawPool(result) {
    return result?.ticketIds?.length ? result.ticketIds : result?.survivorIds || [];
  }

  function keepTally(result, id) {
    return result.stats?.find((item) => item.id === id)?.likeCount || 0;
  }

  function drawReason(result) {
    if (result.mode === "kept_single") {
      return `公共箱里只有这家被保留 · ${keepTally(result, result.winnerId)}/${result.voterCount} 人保留`;
    }
    if (result.mode === "kept_tickets") {
      const keeps = keepTally(result, result.winnerId);
      return `${result.ticketIds.length} 支签里抽中 · 这家有 ${keeps} 支签`;
    }
    if (result.mode === "most_kept_single" || result.mode === "most_kept_random") {
      const votes = result.topKeeps === result.voterCount ? "全员保留" : `最高保留票 · ${result.topKeeps}/${result.voterCount} 人`;
      return result.mode === "most_kept_random" ? votes + " · 同票抽签" : votes;
    }
    return {
      unanimous_single: "唯一入箱的餐厅",
      unanimous_random: "从所有入箱餐厅中抽出"
    }[result.mode] || "饭局结果";
  }

  function drawOptions(pool, current) {
    // 同一家有多张签时，每张签仍单独编号；右侧写这家一共几张签。
    const counts = pool.reduce((map, id) => map.set(id, (map.get(id) || 0) + 1), new Map());
    return pool.map((id, index) => `<li data-draw-option="${index}" class="${index === current ? "current" : ""}">
      <span>${drawNumber(index)}</span><strong>${escapeHtml(drawName(id))}</strong><small>${counts.get(id)}/${pool.length}</small>
    </li>`).join("");
  }

  const ticketBarcode = `<svg class="ticket-barcode" width="52" height="23" viewBox="0 0 52 23" aria-hidden="true">
    <path fill="currentColor" d="M0 0h2v23H0zm4 0h1v23H4zm4 0h3v23H8zm6 0h2v23h-2zm4 0h1v23h-1zm4 0h4v23h-4zm6 0h1v23h-1zm3 0h3v23h-3zm6 0h2v23h-2zm4 0h1v23h-1zm3 0h4v23h-4zm6 0h2v23h-2z"/>
  </svg>`;

  const REEL_FIRST = 2;
  const REEL_DURATION = 4100;

  function buildReel(size, winner, ticket) {
    const rand = seededPrng(ticket);
    const order = Array.from({ length: size }, (_, i) => i);
    for (let i = size - 1; i > 0; i -= 1) {
      const j = Math.floor(rand() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    const first = REEL_FIRST % size;
    if (order[first] === winner) {
      const next = (first + 1) % size;
      [order[first], order[next]] = [order[next], order[first]];
    }
    const stop = REEL_FIRST + Math.max(size + 1, 35);
    const slots = Array.from({ length: stop + 5 }, (_, i) => order[i % size]);
    // Every entry appears before the stop, even when the pool is large.
    slots[stop] = winner;
    const neighbor = order[(order.indexOf(winner) + 1) % size];
    if (slots[stop - 1] === winner) slots[stop - 1] = neighbor;
    if (slots[stop + 1] === winner) slots[stop + 1] = neighbor;
    return { slots, stop };
  }

  function caseReel(draw) {
    const counts = draw.pool.reduce((map, id) => map.set(id, (map.get(id) || 0) + 1), new Map());
    const cardTemplates = draw.pool.map((id, index) => {
      const restaurant = getRestaurantById(id);
      const theme = window.EatMascot.cardTheme(restaurant, index);
      const photo = restaurant?.signatureDishes?.find((dish) => dish.photo?.url)?.photo;
      const pct = Math.round(((counts.get(id) || 1) / Math.max(1, draw.pool.length)) * 100);
      return {
        theme,
        photo,
        label: drawName(id),
        num: drawNumber(index),
        pct
      };
    });
    return `<div class="case-reel" data-case-reel aria-hidden="true">
      <div class="case-track" data-case-track>${draw.reel.slots.map((poolIdx, slotIdx) => {
        const item = cardTemplates[poolIdx];
        const goldCls = draw.gold && slotIdx === draw.reel.stop ? "is-gold-ticket" : "";
        return `<div class="case-card ${goldCls}" style="--slip-face:${item.theme.bar};">
          <div class="case-card-face">
            ${item.photo ? `<img src="${escapeHtml(item.photo.url)}" alt="" loading="lazy" decoding="async" width="120" height="76" draggable="false">` : ""}
            <div class="case-card-label ${goldCls}"><span>${item.pct}%</span><strong>${escapeHtml(item.label)}</strong></div>
          </div>
          <div class="case-card-back">?</div>
        </div>`;
      }).join("")}</div>
      <div class="case-needle"></div>
    </div>`;
  }

  function renderDropRateRows(pool, currentSlotIndex) {
    const counts = new Map();
    pool.forEach((id) => {
      counts.set(id, (counts.get(id) || 0) + 1);
    });
    const activeId = currentSlotIndex >= 0 ? pool[currentSlotIndex] : null;
    return [...counts.entries()].map(([id, cnt], i) => {
      const rest = getRestaurantById(id);
      const theme = window.EatMascot.cardTheme(rest, i);
      const pct = Math.round((cnt / Math.max(1, pool.length)) * 100);
      return `<li class="drop-rate-row ${activeId === id ? "current" : ""}" data-draw-rest="${escapeHtml(id)}"
                  style="--odds-fill:${theme.bar};--odds-pct:${pct}%;">
        <span>${escapeHtml(drawName(id))}</span>
        <small>${cnt} 张签 · ${pct}%</small>
      </li>`;
    }).join("");
  }

  function renderDraw(room) {
    const draw = state.draw;
    const { pool, phase, index, random } = draw;
    draw.gold = isGoldTicketResult(room.result);
    if (phase === "packing") return `<div data-packing>
      ${renderBallotProgress(room, true, draw.replaying)}
      <section class="panel packing-steps" aria-live="polite">
        <ol>
          <li class="is-done"><b>01</b><span>收齐 ${Object.keys(room.votes || {}).length} 份选择</span></li>
          <li class="is-active"><b>02</b><span>${room.result?.ticketIds?.length ? `按保留放签 · 共 ${room.result.ticketIds.length} 张签` : "合并公共箱 · 重复的只算一家"}</span></li>
          <li><b>03</b><span>${draw.pending ? "和房间成员一起开箱" : "封箱，开始开箱抽签"}</span></li>
        </ol>
      </section>
      ${draw.pending ? "" : '<button type="button" class="plain-action packing-skip" data-action="show-draw-result">直接看结果</button>'}
    </div>`;
    const sealed = phase === "sealed";
    const settled = phase === "settled";
    const uniqueCount = new Set(pool).size;
    const mascotFace = settled ? "star" : phase === "rolling" ? "wow" : "nervous";

    return `<section class="draw-desk" aria-labelledby="draw-title">
      <header class="room-stage-bar">
        <div class="room-stage-left">
          ${draw.synced ? "" : '<button type="button" class="stage-back-btn" data-action="show-draw-result" aria-label="跳过动画看结果">⏭</button>'}
          <div class="room-stage-titles">
            <h2 id="draw-title" tabindex="-1">全员交齐 · 开箱</h2>
            <p>${uniqueCount} 家留在箱里 · 共 ${pool.length} 张签</p>
          </div>
        </div>
        <div class="room-stage-badges">
          ${draw.synced ? "" : `<button type="button" class="icon-pill" data-action="toggle-draw-tweaks" aria-expanded="${state.showDrawTweaks}">⚙️ 开箱设置</button>`}
          <button type="button" class="icon-pill draw-audio" data-action="toggle-case-sound" aria-pressed="${!state.caseMuted}">${state.caseMuted ? "🔇 开启音效" : "🔊 关闭音效"}</button>
        </div>
      </header>

      ${state.showDrawTweaks && !draw.synced ? `<div class="draw-tweaks-box" role="region" aria-label="开箱参数调节">
        <label for="draw-duration-range">滚轴时长 <strong><span data-draw-dur-val>${(state.drawDurationMs / 1000).toFixed(1)}</span>s</strong>
          <input id="draw-duration-range" type="range" min="2000" max="8000" step="500" value="${state.drawDurationMs}">
        </label>
        <label><input id="force-gold-toggle" type="checkbox" ${state.forceGoldTicket ? "checked" : ""}> 预览 1/50 隐藏金签皮肤 (goldTicket)</label>
      </div>` : ""}

      <section class="fanju-case-window">
        <div class="fanju-case-bar">
          <h3><span class="win-dots"><i></i><i></i><i></i></span>FANJU_CASE.EXE · 箱内掉率</h3>
          <span class="window-meta">${pool.length} SLIPS</span>
        </div>
        <div class="fanju-case-body">
          <div class="fanju-odds-top">
            <div style="text-align:center;">
              <div class="${settled ? "" : "mascot-shake"}" data-mascot-live>
                ${window.EatMascot.renderSvg({ face: mascotFace, size: 78, showTicket: true, open: !sealed })}
              </div>
              ${draw.synced ? "" : '<button type="button" class="shake-open-tip" data-action="shake-open-case">📱 摇一摇或点我加速</button>'}
            </div>
            <ul class="drop-rate-list" aria-label="箱内掉率">
              ${renderDropRateRows(pool, index)}
            </ul>
          </div>

          <div class="draw-machine" data-draw-phase="${phase}" style="background:#F4EEFF;">
            ${random ? caseReel(draw) : `<div class="draw-slot" aria-hidden="true"></div>
            <div class="draw-paper-stage" aria-hidden="true">
              <div class="draw-paper-back"></div>
              <div class="draw-paper ${phase === "opening" ? "is-unfolding" : ""} ${draw.gold ? "is-gold-ticket" : ""}" data-draw-paper>
                <div class="draw-paper-main">
                  <small data-draw-caption>${settled ? "本轮结果" : drawReason(room.result)}</small>
                  <strong data-draw-name>${index >= 0 ? escapeHtml(drawName(pool[index])) : "即将揭晓"}</strong>
                </div>
                <div class="draw-paper-stub"><span data-draw-number>${settled ? "01" : "✦"}</span>${ticketBarcode}</div>
              </div>
            </div>`}
            <div class="draw-confetti" aria-hidden="true">${Array.from({ length: 12 }, () => "<i></i>").join("")}</div>
            <p class="draw-announcement" role="status" data-draw-announcement></p>
            <div class="draw-machine-footer">
              <div class="draw-meter" role="progressbar" aria-label="开箱进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${settled ? 100 : 0}" data-draw-progress><span></span></div>
              <div class="draw-actions">
                <span class="case-status" data-case-status>${settled ? escapeHtml(drawName(pool[index])) : sealed ? "签箱摇晃中 · 即将滚轴" : "正在开箱揭晓…"}</span>
                ${draw.synced && !settled ? "" : `<button type="button" class="plain-action" data-action="show-draw-result">${settled ? "打开 WINNER.TXT →" : "直接看结果"}</button>`}
              </div>
            </div>
          </div>
        </div>
      </section>
    </section>`;
  }

  function animateDraw() {
    const draw = state.draw;
    if (!draw || draw.pending) return;
    if (draw.phase === "packing") {
      const panel = document.getElementById("ballot-progress");
      let received = -1;
      function packingFrame(now) {
        if (state.draw !== draw || !panel?.isConnected) return;
        if (draw.replaying) {
          const active = state.depositMotions.filter((motion) => motion.start <= now).length;
          if (active !== received) {
            received = active;
            panel.innerHTML = ballotProgressContent(state.room, true, true);
          }
        }
        if (now >= draw.packingUntil) {
          if (!draw.pool.length) {
            finishDraw();
            return;
          }
          draw.phase = "sealed";
          draw.started = now;
          render();
          return;
        }
        state.drawFrame = requestAnimationFrame(packingFrame);
      }
      state.drawFrame = requestAnimationFrame(packingFrame);
      return;
    }
    const machine = document.querySelector("[data-draw-phase]");
    if (!machine) return;
    const track = machine.querySelector("[data-case-track]");
    const width = track ? Number.parseFloat(getComputedStyle(track.firstElementChild).width) : 0;
    const step = track ? width + Number.parseFloat(getComputedStyle(track).columnGap) : 0;
    const meter = machine.querySelector("[data-draw-progress]");
    const resultButton = machine.querySelector('[data-action="show-draw-result"]');
    const status = machine.querySelector("[data-case-status]");
    const announcement = machine.querySelector("[data-draw-announcement]");
    const options = [...document.querySelectorAll("[data-draw-rest]")];
    let highlighted = draw.index;
    let currentSlot = -1;
    let lastLabel = -1;
    const duration = draw.synced ? draw.revealAt - draw.rollingAt : draw.random ? state.drawDurationMs : 850;

    function paint(index) {
      const restId = draw.pool[index];
      options.forEach((row) => row.classList.toggle("current", row.dataset.drawRest === restId));
      highlighted = index;
      draw.index = index;
    }

    function positionReel(progress) {
      const position = REEL_FIRST + (draw.reel.stop - REEL_FIRST) * progress;
      const offCenter = (draw.offCenterRatio || 0) * width * progress;
      track.style.transform = `translate3d(${-(position * step + width / 2 + offCenter)}px,0,0)`;
      const slot = Math.round(position);
      if (slot === currentSlot) return;
      track.children[currentSlot]?.classList.remove("current");
      track.children[slot]?.classList.add("current");
      if (currentSlot !== -1 && progress < 1) playCaseTick(progress);
      currentSlot = slot;
      if (draw.phase !== "sealed" && draw.reel.slots[slot] !== undefined) paint(draw.reel.slots[slot]);
    }

    function rollProgress(t) {
      return 0.86 * (1 - (1 - t) ** 3.4) + 0.14 * t;
    }

    if (track) {
      const currentProgress = Math.min(1, Math.max(0, (performance.now() - draw.started) / duration));
      positionReel(draw.phase === "settled" ? 1 : draw.phase === "rolling" ? rollProgress(currentProgress) : 0);
    }

    function frame(now) {
      if (state.draw !== draw || !machine.isConnected) return;
      let elapsed = Math.max(0, now - draw.started);
      if (draw.phase === "sealed" && elapsed >= 450) {
        if (draw.reduced && draw.synced && now < draw.revealAt) {
          state.drawFrame = requestAnimationFrame(frame);
          return;
        }
        if (draw.reduced || draw.pool.length === 0) {
          finishDraw();
          return;
        }
        draw.phase = machine.dataset.drawPhase = track ? "rolling" : "opening";
        draw.started = draw.rollingAt ?? now;
        elapsed = Math.max(0, now - draw.started);
        status.textContent = track ? "滚轴减速中…" : "正在揭晓…";
        triggerMascotExpr("wow", "转起来了！", 1400);
        if (!track) machine.querySelector("[data-draw-paper]")?.classList.add("is-unfolding");
        playCaseUnlock();
      }
      if (draw.phase === "rolling" || draw.phase === "opening") {
        const progress = Math.min(1, elapsed / duration);
        if (track) positionReel(rollProgress(progress));
        meter.style.setProperty("--draw-progress", progress);
        const label = Math.floor(progress * 10) * 10;
        if (label !== lastLabel) {
          meter.setAttribute("aria-valuenow", String(label));
          lastLabel = label;
        }
        if (progress >= 1) {
          paint(draw.selected);
          const winner = drawName(draw.pool[draw.selected]);
          announcement.textContent = "本轮结果 " + winner;
          status.textContent = (draw.gold ? "✨ 金签抽中 " : draw.random ? "抽中 " : "本轮结果 ") + winner;
          triggerMascotExpr("star", draw.gold ? "✨ 欧皇金签！！" : "就吃这家！", 2000);
          if (!track) {
            machine.querySelector("[data-draw-caption]").textContent = "本轮结果";
            machine.querySelector("[data-draw-name]").textContent = winner;
            machine.querySelector("[data-draw-number]").textContent = "01";
          }
          if (resultButton) resultButton.textContent = "打开 WINNER.TXT →";
          draw.phase = machine.dataset.drawPhase = "settled";
          draw.started = draw.revealAt ?? now;
          playCaseWin();
        }
      }
      if (draw.phase === "settled" && now - draw.started >= 950) {
        finishDraw();
        return;
      }
      state.drawFrame = requestAnimationFrame(frame);
    }

    state.drawFrame = requestAnimationFrame(frame);
  }

  function finishDraw() {
    const draw = state.draw;
    if (!draw || draw.pending || (draw.synced && performance.now() < draw.revealAt)) return;
    const isFocused = ["show-draw-result", "replay-draw"].includes(document.activeElement?.dataset.action);
    markOpenedCase(state.room);
    rememberResult(state.room);
    state.depositMotions = [];
    cancelDraw();
    state.resultMotion = !matchMedia("(prefers-reduced-motion: reduce)").matches;
    render({ focus: isFocused ? ".result-note h2" : "" });
  }

  function renderDrawRecord(result) {
    const proof = result.draw;
    if (!proof) return `<details class="panel draw-record">
      <summary>查看决定依据</summary>
      <p>${drawReason(result)}，直接胜出。</p>
      <button class="plain-action" data-action="replay-draw">重播揭晓</button>
    </details>`;
    const { ticket, slot, size } = proof;
    return `<details class="panel draw-record">
      <summary>查看抽签记录 · ${size} 支签 · 抽中 ${drawNumber(slot - 1)} 号</summary>
      <p>随机数 <strong>${ticket}</strong> 除以 ${size} 取余再加 1，得到 ${drawNumber(slot - 1)} 号。</p>
      <ol class="draw-options">${drawOptions(drawPool(result), slot - 1)}</ol>
      <button class="plain-action" data-action="replay-draw">重播投签和开箱</button>
    </details>`;
  }

  function renderRevealedView(r) {
    const res = r.result || computeRoomResult(r);
    const canDeal = r.host_id === state.profile.uid;
    const full = r.filters?.mode === "full";
    const newRound = full ? "start-full-screening" : "next-batch";

    if (["no_intersection", "empty_shared_box", "nothing_kept"].includes(res.mode)) {
      const copy = {
        empty_shared_box: ["公共箱还是空的", "进箱需要有人想吃，且没人否决。可以再开一局重新选。"],
        nothing_kept: ["这轮没有店留下", "公共箱里的店都有人否决了。可以再开一局重新选。"]
      }[res.mode];
      const compRest = getRestaurantById(res.compromiseId);
      return `
        <div class="panel window-card">
          <div class="window-bar"><h2><span class="win-dots"><i></i><i></i><i></i></span>EMPTY_BOX.TXT</h2></div>
          <div class="window-body" style="text-align:center;">
            <div style="margin-bottom:8px;">${window.EatMascot.renderSvg({ face: "sad", size: 80, showTicket: false })}</div>
            <h2 class="panel-title">${copy?.[0] || "这轮没有餐厅入箱"}</h2>
            <p class="panel-sub">${copy?.[1] || (full ? "每家候选都收到过排除票。可以重新筛一轮，或回首页调整条件。"
              : "可以换一批餐厅，或一起讨论被排除票最少的一家。")}</p>
            ${canDeal ? `<button class="btn btn-primary cta-launch" style="margin-bottom:14px;" data-action="${newRound}">
              ${full ? "重新开启初筛" : "筛选下一批候选"}
            </button>` : ""}
            ${compRest && !full ? `<div style="text-align:left;"><p class="panel-sub">排除票最少的餐厅</p>${renderRestaurantCardInner(compRest)}</div>` : ""}
            <button class="plain-action" data-action="leave-room">结束饭局返回首页</button>
          </div>
        </div>
      `;
    }

    const winnerRest = getRestaurantById(res.winnerId);
    const otherSurvivors = (res.survivorIds || [])
      .filter((id) => id !== res.winnerId)
      .map((id) => getRestaurantById(id))
      .filter(Boolean);
    const ticketNo = drawNumber(res.draw ? res.draw.slot - 1 : Math.max(0, (r.candidate_ids || []).indexOf(res.winnerId)));
    const dish = winnerRest?.signatureDishes?.find((item) => item.photo?.url);
    const visit = currentRoomVisit(r);
    const gold = isGoldTicketResult(res);
    const destiny = isDestinyThreeInRow(res.winnerId);
    const reactions = readRoomReactions(r);
    const myReaction = reactions.find((item) => item.uid === state.profile.uid)?.sticker || "";
    const floating = state.floatingSticker && Date.now() - state.floatingSticker.id < 1200 ? state.floatingSticker : null;
    if (!floating) state.floatingSticker = null;
    const floatIdx = floating ? Math.max(0, STICKER_OPTIONS.indexOf(floating.sticker)) : 0;

    return `
      ${renderRoomStageHeader(r, "开箱揭晓 · WINNER.TXT")}
      <section class="result-note winner-window ${state.resultMotion ? "result-arrival" : ""}">
        <div class="winner-window-bar ${gold ? "is-gold-ticket" : ""}">
          <h2><span class="win-dots"><i></i><i></i><i></i></span>WINNER.TXT · NO.${ticketNo}</h2>
          <span class="window-meta" style="background:#111;color:#FFE45C;">${gold ? "GOLD 1/50" : "PICKED"}</span>
        </div>
        <div class="winner-body">
          ${dish ? `<figure class="winner-photo result-hero-photo">
            <img src="${escapeHtml(dish.photo.url)}" alt="${escapeHtml(dish.name)}" width="420" height="320">
          </figure>` : `<div style="text-align:center;" data-mascot-live>${window.EatMascot.renderSvg({ face: "star", size: 96, showTicket: true })}</div>`}
          <div class="result-ticket-copy" style="padding:0;">
            <div>
              ${gold ? `<span class="gold-badge">✨ 1/50 隐藏金签 · 欧皇附体</span>` : ""}
              ${destiny ? `<span class="destiny-badge">🎯 命中注定 · 连中三次！</span>` : ""}
            </div>
            <div style="display:flex;align-items:center;gap:10px;">
              <h2 class="winner-title" tabindex="-1">${escapeHtml(drawName(res.winnerId))}</h2>
              <span data-mascot-live style="position:relative;flex-shrink:0;">
                ${window.EatMascot.renderSvg({ face: state.mascot.face === "bean" ? "happy" : state.mascot.face, size: 52, showTicket: true })}
                ${state.mascot.say ? `<span class="mascot-bubble">${escapeHtml(state.mascot.say)}</span>` : ""}
              </span>
            </div>
            <p class="ticket-reason">${drawReason(res)}</p>
            <div class="ticket-links">
              ${externalLink("查看地图去吃饭 ↗", winnerRest?.links?.googleMaps, "btn btn-primary cta-launch")}
              ${winnerRest ? `<button class="btn meal-result-btn" data-action="open-meal-review"
                data-id="${escapeHtml(winnerRest.id)}" data-key="${escapeHtml(visit.key)}">
                ${visit.rating ? "我的餐后评价" : "写餐后评价"}</button>` : ""}
            </div>

            <div class="reaction-stage" aria-label="表态贴纸">
              ${floating ? `<span class="floating-sticker" style="left:${12.5 + floatIdx * 25}%;">${escapeHtml(floating.sticker)}</span>` : ""}
              <div class="reaction-bar" role="group" aria-label="贴纸回应">
                ${STICKER_OPTIONS.map((st) => `<button type="button" class="sticker-btn ${myReaction === st ? "is-picked" : ""}"
                  data-action="send-sticker" data-sticker="${escapeHtml(st)}" aria-pressed="${myReaction === st}">${escapeHtml(st)}</button>`).join("")}
              </div>
              ${reactions.length ? `<div class="reaction-chips" aria-live="polite">
                ${reactions.map((item) => `<span class="reaction-chip">${escapeHtml(item.avatar)} ${escapeHtml(item.uid === state.profile.uid ? "你" : item.name)} · ${escapeHtml(item.sticker)}</span>`).join("")}
              </div>` : ""}
            </div>
          </div>
        </div>
      </section>

      ${renderDrawRecord(res)}

      <div class="result-detail">${renderRestaurantCardInner(winnerRest)}</div>

      ${
        otherSurvivors.length > 0
          ? `<div class="panel" style="margin-top:14px;">
               <div class="eyebrow">同箱备选</div>
               ${otherSurvivors
                 .map(
                   (s) => `<div style="font-size:13px;padding:6px 0;border-bottom:1px dashed var(--border);">
                             <strong>${escapeHtml(s.nameZh)}</strong> · ${compactPrice(s)} ${externalLink("地图", s.links?.googleMaps, "inline-map")}
                           </div>`
                 )
                 .join("")}
             </div>`
          : ""
      }

      <div class="secondary-links-row" style="margin-top:14px;justify-content:space-between;">
        ${canDeal ? `<button class="plain-action" data-action="${newRound}">${full ? "重新开启初筛 →" : "换一批候选再抽 →"}</button>` : "<span></span>"}
        <button class="plain-action" data-action="leave-room">结束饭局返回首页</button>
      </div>
    `;
  }

  // ============================================================
  // 模态框（个人忌口设置 / 餐厅库编辑器）
  // ============================================================
  function renderModal() {
    if (!state.activeModal) return "";

    if (state.activeModal === "meal-review") {
      const visit = state.reviewDraft;
      const restaurant = findCatalogRestaurant(visit.id);
      const sigDishes = (restaurant?.signatureDishes || []).map((d) => d.name).filter(Boolean);
      const feedbackTags = window.EatTaste.FEEDBACK_TAGS || [];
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
                  data-action="set-review-rating" data-rating="${n}" role="radio" aria-checked="${visit.rating === n}"
                  aria-label="${n}星">★</button>`).join("")}
              </div>
              <span class="star-caption">${escapeHtml(RATING_CAPTIONS[visit.rating] || "点击星星打分 (1–5★)")}</span>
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
                      data-action="toggle-review-dish" data-kind="good" data-dish="${escapeHtml(dishName)}">👍 必点</button>
                    <button type="button" class="dish-toggle bad ${isBad ? "active" : ""}"
                      data-action="toggle-review-dish" data-kind="bad" data-dish="${escapeHtml(dishName)}">💣 踩雷</button>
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
                data-action="toggle-review-tag" data-tag="${tag.id}">${escapeHtml(tag.label)}</button>`).join("")}
            </div>
          </div>

          <div class="meal-field-group">
            <div class="meal-field-label"><span>下次选店倾向</span><small>影响个人推荐排序</small></div>
            <div class="pref-segmented" role="radiogroup" aria-label="下次选店倾向">
              <button type="button" class="pref-btn ${currentPref === "normal" ? "active" : ""}" data-action="set-review-pref" data-pref="normal">✨ 正常推荐</button>
              <button type="button" class="pref-btn ${currentPref === "boost" ? "active" : ""}" data-action="set-review-pref" data-pref="boost">❤️ 偏爱加权</button>
              <button type="button" class="pref-btn ${currentPref === "avoid" ? "active" : ""}" data-action="set-review-pref" data-pref="avoid">🚫 个人避雷</button>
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

    if (state.activeModal === "meals") {
      const dateFormat = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeZone: "Europe/London" });
      const summary = visitSummary();
      const taste = personalTaste();
      const labels = window.EatTaste.FEATURE_LABELS || {};
      const tagMap = new Map((window.EatTaste.FEEDBACK_TAGS || []).map((t) => [t.id, t]));
      const sortedTaste = Object.entries(taste)
        .filter(([, score]) => score !== 0)
        .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
        .slice(0, 8);

      const allVisits = readVisits();
      const ratedVisits = allVisits.filter((v) => Number.isInteger(v.rating) && findCatalogRestaurant(v.id));
      const filteredVisits = ratedVisits.filter((v) => {
        if (state.mealsFilter === "top") return v.rating >= 4 || v.preference === "boost";
        if (state.mealsFilter === "avoid") return v.rating <= 2 || v.preference === "avoid";
        return true;
      });

      const pendingHtml = summary.pending.length ? `
        <div class="section-label" style="margin-top:4px;"><span>待评价的开奖饭局</span><span class="section-hint">${summary.pending.length} 顿待打卡</span></div>
        <ul class="meal-history" style="margin-bottom:14px;">
          ${summary.pending.map((visit) => {
            const rest = findCatalogRestaurant(visit.id);
            if (!rest) return "";
            return `<li class="meal-entry pending-entry">
              <div class="meal-entry-top">
                <strong>🎯 ${escapeHtml(rest.nameZh || rest.name)}</strong>
                <time datetime="${escapeHtml(visit.date)}">${dateFormat.format(new Date(visit.date))}</time>
              </div>
              <div class="meal-entry-foot">
                <span style="font-size:12.5px;color:var(--text-muted);">抽中过这家，吃得怎么样？</span>
                <button class="btn btn-primary" data-action="open-meal-review" data-id="${escapeHtml(visit.id)}" data-key="${escapeHtml(visit.key)}">写评价</button>
              </div>
            </li>`;
          }).join("")}
        </ul>` : "";

      const historyHtml = filteredVisits.map((visit) => {
        const restaurant = findCatalogRestaurant(visit.id);
        if (!restaurant) return "";
        const stars = "★".repeat(visit.rating) + "☆".repeat(5 - visit.rating);
        const liked = [...new Set([...(visit.likedDishes || []), ...(visit.dish ? [visit.dish] : [])])];
        const disliked = visit.dislikedDishes || [];
        const prefBadge = visit.preference === "boost" ? `<span class="mini-tag good">❤️ 偏爱</span>`
          : visit.preference === "avoid" ? `<span class="mini-tag bad">🚫 避雷</span>` : "";
        return `<li class="meal-entry">
          <div class="meal-entry-top">
            <div>
              <strong>${escapeHtml(restaurant.nameZh || restaurant.name)}</strong>
              ${prefBadge}
            </div>
            <span class="meal-entry-stars" aria-label="${visit.rating}分">${stars}</span>
          </div>
          <div class="meal-entry-tags">
            <time datetime="${escapeHtml(visit.date)}">${dateFormat.format(new Date(visit.date))}</time>
            ${visit.spend ? `<span class="mini-tag">实付 £${visit.spend}</span>` : ""}
            ${liked.map((d) => `<span class="mini-tag good">👍 ${escapeHtml(d)}</span>`).join("")}
            ${disliked.map((d) => `<span class="mini-tag bad">💣 ${escapeHtml(d)}</span>`).join("")}
            ${(visit.tags || []).map((tid) => {
              const t = tagMap.get(tid);
              return t ? `<span class="mini-tag ${t.tone === "bad" ? "bad" : ""}">${escapeHtml(t.label)}</span>` : "";
            }).join("")}
          </div>
          ${visit.note ? `<p class="meal-entry-note">${escapeHtml(visit.note)}</p>` : ""}
          <div class="meal-entry-foot">
            <span style="font-size:12px;color:var(--text-subtle);">${escapeHtml(restaurant.area)}</span>
            <button class="btn btn-secondary" data-action="open-meal-review" data-id="${escapeHtml(visit.id)}"
              data-key="${escapeHtml(visit.key)}">编辑</button>
          </div>
        </li>`;
      }).join("");

      const pickableRests = allKnownRestaurants().filter((r) => !r.unavailable);

      return renderSheet("餐后反馈 · 我的口味手账", `
        <div class="taste-overview-card">
          <div class="stats-grid">
            <div class="stat-cell"><strong>${summary.ratedCount}</strong><span>已评餐次</span></div>
            <div class="stat-cell"><strong>${summary.ratedCount ? summary.avgRating + "★" : "—"}</strong><span>平均打分</span></div>
            <div class="stat-cell"><strong>${summary.favoriteIds.size}</strong><span>红榜偏爱</span></div>
            <div class="stat-cell"><strong>${summary.avoidIds.size}</strong><span>个人避雷</span></div>
          </div>
          ${sortedTaste.length ? `<div class="taste-bars">
            ${sortedTaste.map(([key, score]) => `<span class="taste-pill ${score > 0 ? "pos" : "neg"}">
              ${escapeHtml(labels[key] || key)} ${score > 0 ? "+" + score : score}
            </span>`).join("")}
          </div>` : `<p class="panel-sub" style="margin:10px 0 0;font-size:12.5px;">记录 1–2 顿用餐体验后，这里会自动生成你的专属菜系与风味偏好画像，并在选店卡片上标注你的红黑榜记忆。</p>`}
        </div>

        <details class="quick-log-box" ${summary.ratedCount === 0 ? "open" : ""}>
          <summary><span>＋ 直接选一家吃过的店写反馈</span><small style="font-weight:500;color:var(--text-muted);">无需先开房间</small></summary>
          <div class="quick-log-body">
            <input id="meal-picker-search" class="input-box" type="search" placeholder="搜索中英文店名或区域（如：烧腊 / Soho）">
            <div class="quick-log-list">
              ${pickableRests.map((item) => `<div class="quick-log-item" data-picker-name="${escapeHtml(item.nameZh + " " + item.name + " " + item.area)}">
                <div class="quick-log-name"><strong>${escapeHtml(item.nameZh || item.name)}</strong><small>${escapeHtml(item.area)}</small></div>
                <button type="button" class="icon-pill" data-action="open-meal-review" data-id="${escapeHtml(item.id)}">写评价</button>
              </div>`).join("")}
            </div>
          </div>
        </details>

        ${pendingHtml}

        ${ratedVisits.length ? `
          <div class="meals-toolbar">
            <div class="segmented" role="tablist" aria-label="评价筛选">
              <button type="button" class="${state.mealsFilter === "all" ? "active" : ""}" data-action="set-meals-filter" data-filter="all">全部 (${ratedVisits.length})</button>
              <button type="button" class="${state.mealsFilter === "top" ? "active" : ""}" data-action="set-meals-filter" data-filter="top">红榜</button>
              <button type="button" class="${state.mealsFilter === "avoid" ? "active" : ""}" data-action="set-meals-filter" data-filter="avoid">避雷</button>
            </div>
            ${summary.avgSpend ? `<span style="font-size:12.5px;color:var(--text-muted);">实付均价 £${summary.avgSpend}</span>` : ""}
          </div>
          ${historyHtml ? `<ul class="meal-history">${historyHtml}</ul>` : '<p class="panel-sub">该分类下暂无记录。</p>'}
        ` : ""}

        <div class="meals-backup-bar">
          <span style="font-size:12px;color:var(--text-subtle);">评价与备忘录仅存本机，可导出备份</span>
          <div style="display:flex;gap:8px;">
            ${allVisits.length ? `<button type="button" class="icon-pill" data-action="export-visits">导出备份</button>` : ""}
            <button type="button" class="icon-pill" data-action="trigger-import-visits">导入恢复</button>
            <input id="import-visits-input" type="file" accept="application/json" hidden>
          </div>
        </div>
      `);
    }

    if (state.activeModal === "restaurant-detail") {
      const restaurant = findCatalogRestaurant(state.detailId);
      if (!restaurant) return "";
      const summary = visitSummary().byRestaurant.get(restaurant.id);
      return renderSheet("餐厅菜品与评价", `
        ${renderRestaurantCardInner(restaurant, "", true)}
        <div class="library-review">
          <div class="btn-row">
            <button class="btn btn-primary" data-action="open-meal-review" data-id="${escapeHtml(restaurant.id)}"
              ${summary ? `data-key="${escapeHtml(summary.latest.key)}"` : ""}>${summary ? "编辑最近一次评价" : "吃过了 · 写餐后评价"}</button>
            ${summary ? `<button class="btn btn-secondary" data-action="open-meal-review" data-id="${escapeHtml(restaurant.id)}">再记一次新用餐</button>` : ""}
          </div>
        </div>`, "back-to-library");
    }

    if (state.activeModal === "taste-wall") {
      const selected = new Set(state.seedDraft || []);
      return renderSheet("选几道你常吃的菜", `
        <p class="panel-sub">选 3–8 类平时常点的菜，「按口味推荐」会先参考这些。之后的餐后评分会逐渐覆盖这里的选择。</p>
        <div class="taste-wall">${tasteWallTiles().map((tile) => {
          const label = window.EatTaste.DISH_CATEGORIES[tile.id];
          const [emoji, ...words] = label.split(" ");
          return `<button type="button" class="taste-tile" data-action="toggle-seed" data-id="${escapeHtml(tile.id)}" aria-pressed="${selected.has(tile.id)}">
            ${tile.photo ? `<img src="${escapeHtml(tile.photo)}" alt="" loading="lazy" decoding="async" draggable="false">`
              : `<span class="taste-tile-emoji" aria-hidden="true">${emoji}</span>`}
            <span class="taste-tile-label">${escapeHtml(words.join(" "))}</span>
            <small>${tile.count} 道 · ${escapeHtml(tile.example)}</small>
          </button>`;
        }).join("")}</div>
        <div class="ballot-dock"><span data-seed-count aria-live="polite">${selected.size ? `已选 ${selected.size} 类` : "至少选 1 类"}</span>
          <button class="btn btn-primary" data-action="save-seeds">保存</button></div>`, "close-taste-wall");
    }

    if (state.activeModal === "profile") {
      return `
        <div class="modal-backdrop" data-action="backdrop-close">
          <div class="modal-sheet" role="dialog" aria-modal="true" aria-labelledby="profile-title">
            <div class="window-bar"><h3 id="profile-title">我的个人设置</h3><button class="window-close" data-action="close-modal" aria-label="关闭设置">×</button></div>
            <div class="window-body">
            <p class="panel-sub">保存在你自己的手机浏览器里，每次进新房间自动带上忌口。</p>

            <div class="section-label">选择头像与昵称</div>
            <div class="chip-group" style="margin-bottom:10px;">
              ${AVATARS.map(
                (av) => `<button type="button" class="chip ${state.profileAvatarDraft === av ? "active" : ""}" data-action="pick-avatar" data-avatar="${av}">${av}</button>`
              ).join("")}
            </div>
            <input id="prof-name-input" class="input-box" value="${escapeHtml(state.profileNameDraft)}" maxlength="16" placeholder="输入你的昵称" />

            <div class="section-label">我的长期硬性忌口（发牌自动避雷）</div>
            <div class="chip-group" style="margin-bottom:18px;">
              ${DIETARY_OPTIONS.map(
                (d) => `
                <button type="button" class="chip ${state.profileDietaryDraft.includes(d.id) ? "active" : ""}"
                        data-action="toggle-my-diet" data-id="${d.id}">${d.label}</button>`
              ).join("")}
            </div>

            ${tasteWallTiles().length ? `<button type="button" class="btn btn-secondary" style="margin-bottom:12px;" data-action="open-taste-wall">
              常吃的菜${(state.profile.seedCategories || []).length ? `（已选 ${state.profile.seedCategories.length} 类）` : ""} · 修改</button>` : ""}
            <label class="share-taste"><input id="share-taste" type="checkbox" ${state.profileShareTasteDraft ? "checked" : ""}>
              <span>参加饭局时分享口味倾向<small>房间可用菜系、风味和常吃菜品类别的分数做推荐。餐后评价原文留在当前浏览器。</small></span></label>
            <button class="btn btn-primary" data-action="save-profile">保存设置</button>
            </div>
          </div>
        </div>
      `;
    }

    if (state.activeModal === "db") {
      const photographedCount = state.restaurants.filter((restaurant) => !restaurant.unavailable &&
        restaurant.signatureDishes?.filter((dish) => dish.photo?.url).length >= 2).length;
      return `
        <div class="modal-backdrop" data-action="backdrop-close">
          <div class="modal-sheet" role="dialog" aria-modal="true" aria-labelledby="library-title">
            <div class="window-bar"><h3 id="library-title">餐厅库 · ${state.restaurants.length} 家</h3><button class="window-close" data-action="close-modal" aria-label="关闭餐厅库">×</button></div>
            <div class="window-body">
            <p class="panel-sub">${photographedCount} 家可选餐厅已收录至少两道带图推荐菜。点开餐厅可查看现有菜单、照片出处和食客评价。</p>

            <div class="btn-row" style="margin-bottom:14px;">
              <button class="btn btn-primary" data-action="export-json">📥 导出 restaurants.json</button>
              <button class="btn btn-secondary" data-action="reset-custom-db">恢复默认库</button>
            </div>

            <details class="quick-log-box">
              <summary><span>➕ 快速添加一家新餐厅</span><small style="font-weight:600;color:var(--text-muted);">本机即时生效</small></summary>
              <div class="quick-log-body">
                <input id="new-r-zh" class="input-box" placeholder="中文店名（如：三叔烧腊）" />
                <input id="new-r-en" class="input-box" placeholder="英文店名（如：Three Uncles）" />
                <div class="btn-row">
                  <select id="new-r-zone" class="input-box">
                    <option value="ucl_walk">学校步行圈</option>
                    <option value="chinatown_soho">唐人街 / Soho</option>
                    <option value="kings_cross">King's Cross</option>
                  </select>
                  <select id="new-r-cuisine" class="input-box">
                    ${CUISINE_OPTIONS.map((c) => `<option value="${c.id}">${escapeHtml(c.label)}</option>`).join("")}
                  </select>
                </div>
                <div class="btn-row">
                  <input id="new-r-menu" class="input-box" type="number" min="1" step="0.5" placeholder="主菜参考价 £ (如 14)" />
                  <input id="new-r-sc" class="input-box" type="number" min="0" step="0.5" value="12.5" placeholder="服务费% (如 12.5)" />
                </div>
                <input id="new-r-dish" class="input-box" placeholder="招牌主菜名 + 价格（如：脆皮烧肉饭 £12.5）" />
                <input id="new-r-dish-img" class="input-box" placeholder="与菜品对应的照片 https:// URL（可留空）" />
                <div style="font-size:12.5px;font-weight:750;">可照顾的饮食需求（勾选店内可提供的选项）</div>
                <div class="chip-group">
                  <label class="chip"><input type="checkbox" id="new-r-non-spicy" checked> 有不辣菜</label>
                  <label class="chip"><input type="checkbox" id="new-r-seafood-free" checked> 有无海鲜菜</label>
                  <label class="chip"><input type="checkbox" id="new-r-beef-free" checked> 有无牛肉菜</label>
                  <label class="chip"><input type="checkbox" id="new-r-veg" checked> 素食友好</label>
                  <label class="chip"><input type="checkbox" id="new-r-halal"> 清真 / 无猪肉</label>
                </div>
                <input id="new-r-pros" class="input-box" placeholder="👍 优点一句话（如：烧鸭皮脆肉嫩，大桌好坐）" />
                <input id="new-r-cons" class="input-box" placeholder="🤏 槽点一句话（如：饭点需排15分钟，偏咸）" />
                <button class="btn btn-primary" data-action="add-new-rest">保存添加</button>
              </div>
            </details>

            <label class="library-search" for="library-search">搜索餐厅或菜品</label>
            <input class="input-box" id="library-search" type="search" placeholder="输入店名或菜名，如拉面、Tribute">
            <div class="library-list">
              ${state.restaurants
                .map(
                  (item) => `
                  <div class="library-row" data-library-name="${escapeHtml([item.nameZh, item.name, ...(item.signatureDishes || []).map((d) => d.name)].join(" "))}">
                    <button class="library-entry" data-action="restaurant-detail" data-id="${escapeHtml(item.id)}">
                      ${item.signatureDishes?.[0]?.photo?.url ? `<img class="library-thumb" loading="lazy" draggable="false" alt="" src="${escapeHtml(item.signatureDishes[0].photo.url)}">` : ""}
                      <span><strong>${escapeHtml(item.nameZh || item.name)}</strong>
                      <small>${escapeHtml(item.cuisineLabel)}</small></span></button>
                    <div>
                      <span class="library-price">${item.unavailable ? "已停用" : compactPrice(item)}</span>
                    </div>
                    <div class="library-ops">
                      <button class="icon-pill" data-action="restaurant-detail" data-id="${escapeHtml(item.id)}">菜品与评价</button>
                      <button class="plain-action library-delete" data-action="delete-rest" data-id="${item.id}" aria-label="删除 ${escapeHtml(item.nameZh || item.name)}">删除</button>
                    </div>
                  </div>`
                )
                .join("")}
            </div>

            <button class="btn btn-secondary" style="margin-top:14px;" data-action="close-modal">完成关闭</button>
            </div>
          </div>
        </div>
      `;
    }

    return "";
  }

  // ============================================================
  // 手势滑动控制（左滑 ❌ 删掉 / 右滑 ✅ 可以吃）
  // ============================================================
  function renderSheet(title, body, close = "close-modal") {
    return `<div class="modal-backdrop" data-action="${close === "close-modal" ? "backdrop-close" : ""}">
      <section class="modal-sheet meal-sheet" role="dialog" aria-modal="true" aria-labelledby="meal-title">
        <div class="window-bar"><h3 id="meal-title">${title}</h3>
          <button class="window-close" aria-label="关闭${title}" data-action="${close}">×</button>
        </div>
        <div class="window-body">${body}</div>
      </section>
    </div>`;
  }

  let swipeAnimating = false;

  function animateSwipeCommit(direction, commit) {
    const card = document.querySelector("[data-gesture]");
    if (state.savingBallot) return;
    const mode = direction === "meh" ? "meh" : (direction === true || direction === "like") ? "like" : "pass";
    if (!card || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      if (mode === "like") {
        state.skipStreak = 0;
        triggerQianxiangToast("咕嘟～吃进去了", 1400);
        triggerMascotExpr("happy", "", 1200);
      } else if (mode === "pass") {
        state.skipStreak += 1;
      }
      commit();
      return;
    }
    if (swipeAnimating) return;
    swipeAnimating = true;
    if (mode === "meh") {
      const nextScale = mehScale(state.mehPresses + 1);
      document.getElementById("main-view")?.style.setProperty("--meh-scale", nextScale);
    }
    const stamp = card.querySelector(`.swipe-stamp.${mode}`);
    if (stamp) stamp.style.opacity = "1";
    card.classList.remove("dragging", "card-enter");
    card.style.setProperty("--lift", "1");

    const mascotBox = mode === "like" ? document.querySelector("#main-view .qianxiang-mascot") : null;
    if (mode === "like" && mascotBox) {
      state.skipStreak = 0;
      const cardRect = card.getBoundingClientRect();
      const boxRect = mascotBox.getBoundingClientRect();
      const dx = Math.round(boxRect.left + boxRect.width * 0.5 - (cardRect.left + cardRect.width * 0.5));
      const dy = Math.round(boxRect.top + 16 - (cardRect.top + Math.min(180, cardRect.height * 0.35)));
      card.style.setProperty("--slot-dx", `${dx}px`);
      card.style.setProperty("--slot-dy", `${dy}px`);
      mascotBox.classList.add("open");
      card.classList.add("fly-into-box");
      setTimeout(() => {
        mascotBox.classList.remove("open");
      }, 410);
      setTimeout(() => {
        swipeAnimating = false;
        triggerQianxiangToast("咕嘟～吃进去了", 1600);
        state.mascot.face = "happy";
        state.mascot.say = "";
        if (card.isConnected) commit();
        const freshBox = document.querySelector("#main-view .qianxiang-mascot");
        const freshFlip = document.querySelector("#main-view .qianxiang-flip");
        freshBox?.classList.add("gulp");
        freshFlip?.classList.add("is-flipping");
        triggerMascotExpr("happy", "", 1300);
      }, 540);
      return;
    }

    if (mode === "pass") {
      state.skipStreak += 1;
      card.classList.add("fly-skip-left");
      setTimeout(() => {
        swipeAnimating = false;
        if (card.isConnected) commit();
        triggerMascotExpr(state.skipStreak >= 3 ? "dizzy" : "wink", state.skipStreak >= 3 ? "挑花眼啦…" : "下一家！", 950);
      }, 330);
      return;
    }

    if (mode === "like") state.skipStreak = 0;
    card.classList.add(mode === "meh" ? "swipe-fly-meh" : "swipe-fly-right");
    const finish = () => {
      clearTimeout(timeout);
      card.removeEventListener("transitionend", onTransition);
      swipeAnimating = false;
      if (card.isConnected) commit();
      if (mode === "like") triggerMascotExpr("happy", "收好啦！", 1000);
    };
    const onTransition = (event) => {
      if (event.target === card && event.propertyName === "transform") finish();
    };
    const timeout = setTimeout(finish, 240);
    card.addEventListener("transitionend", onTransition);
  }

  function bindSwipeGesture() {
    const card = document.querySelector("[data-gesture]");
    if (!card || state.activeModal) return;
    const controls = new AbortController();
    const options = { signal: controls.signal };
    const left = card.querySelector(".swipe-stamp.pass");
    const right = card.querySelector(".swipe-stamp.like");
    const accept = (keep) => {
      animateSwipeCommit(keep, () => {
        if (card.dataset.gesture === "shortlist") reviewCandidate(card.dataset.id, keep);
        else applySwipeChoice(keep ? "like" : "pass");
      });
    };
    let gesture;

    function reset() {
      const id = gesture?.id;
      gesture = null;
      card.classList.remove("dragging");
      card.style.removeProperty("--drag-offset");
      card.style.removeProperty("--drag-tilt");
      card.style.removeProperty("--lift");
      card.classList.remove("is-armed");
      card.closest(".swipe-stage")?.style.removeProperty("--pull");
      left.style.opacity = "";
      right.style.opacity = "";
      if (id != null && card.hasPointerCapture(id)) card.releasePointerCapture(id);
    }

    card.addEventListener("pointerdown", (event) => {
      if (swipeAnimating || !event.isPrimary || event.button !== 0 || gesture
        || event.target.closest("a, button, summary, input, textarea, select, .dishes-scroll")) return;
      const now = performance.now();
      gesture = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        lastX: event.clientX,
        lastT: now,
        vx: 0,
        locked: false,
        offset: 0,
        armed: false,
        pivot: 1
      };
      const box = card.getBoundingClientRect();
      // 抓在卡片下半部时反向倾斜，像真的捏住一张纸
      gesture.pivot = event.clientY - box.top > box.height * 0.55 ? -1 : 1;
      card.style.transformOrigin = `${Math.round(event.clientX - box.left)}px ${Math.round(Math.min(box.height, event.clientY - box.top))}px`;
    }, options);

    window.addEventListener("pointermove", (event) => {
      if (gesture?.id !== event.pointerId) return;
      const now = performance.now();
      const dt = Math.max(1, now - gesture.lastT);
      gesture.vx = 0.65 * ((event.clientX - gesture.lastX) / dt) + 0.35 * gesture.vx;
      gesture.lastX = event.clientX;
      gesture.lastT = now;

      const dx = event.clientX - gesture.x;
      const dy = event.clientY - gesture.y;
      if (!gesture.locked) {
        if (Math.abs(dy) > 9 && Math.abs(dy) > Math.abs(dx)) {
          reset();
          return;
        }
        if (Math.abs(dx) < 10 || Math.abs(dx) <= Math.abs(dy) * 1.25) return;
        gesture.locked = true;
        card.classList.remove("card-enter");
        card.classList.add("dragging");
        card.setPointerCapture(event.pointerId);
      }
      gesture.offset = dx;
      const rubber = (value, limit) => Math.sign(value) * (Math.abs(value) <= limit ? Math.abs(value)
        : limit + (Math.abs(value) - limit) * 0.35);
      const lift = Math.min(1, Math.abs(dx) / 140);
      card.style.setProperty("--drag-offset", `${rubber(dx * 0.92, 150).toFixed(1)}px`);
      card.style.setProperty("--drag-tilt", `${(gesture.pivot * Math.max(-8, Math.min(8, dx * 0.045))).toFixed(2)}deg`);
      card.style.setProperty("--lift", lift.toFixed(3));
      card.closest(".swipe-stage")?.style.setProperty("--pull", lift.toFixed(3));
      const limit = Math.max(54, Math.min(92, card.offsetWidth * 0.18));
      const armed = Math.abs(dx) >= limit;
      if (armed !== gesture.armed) {
        gesture.armed = armed;
        card.classList.toggle("is-armed", armed);
        if (armed) navigator.vibrate?.(8);
      }
      const strength = Math.min(1, Math.max(0, (Math.abs(dx) - 14) / 58));
      left.style.opacity = dx < 0 ? String(strength) : "0";
      right.style.opacity = dx > 0 ? String(strength) : "0";
    }, options);

    window.addEventListener("pointerup", (event) => {
      if (gesture?.id !== event.pointerId) return;
      const { locked, offset, x, vx } = gesture;
      const threshold = Math.max(54, Math.min(92, card.offsetWidth * 0.18));
      const displacement = Number.isFinite(event.clientX) ? event.clientX - x : offset;
      const flicked = Math.abs(vx) > 0.52 && Math.abs(displacement) > 26 && Math.sign(vx) === Math.sign(displacement);
      if (locked && (Math.abs(displacement) >= threshold || flicked)) {
        const id = gesture.id;
        gesture = null;
        if (id != null && card.hasPointerCapture(id)) card.releasePointerCapture(id);
        const speed = Math.min(3, Math.max(0.6, Math.abs(vx)));
        card.style.setProperty("--fly-ms", `${Math.round(Math.max(150, Math.min(260, 260 / speed)))}ms`);
        accept(displacement > 0);
        return;
      }
      reset();
    }, options);
    const cancelGesture = (event) => {
      if (gesture?.id === event.pointerId) reset();
    };
    window.addEventListener("pointercancel", cancelGesture, options);
    card.addEventListener("lostpointercapture", (event) => {
      if (event.target === card) cancelGesture(event);
    }, options);
    window.addEventListener("blur", reset, options);
    window.addEventListener("keydown", (event) => {
      if (swipeAnimating || state.activeModal || event.repeat || event.altKey || event.ctrlKey || event.metaKey
        || !["ArrowLeft", "ArrowRight", "ArrowDown"].includes(event.key)
        || event.target.closest?.("input, textarea, select, a, summary, [contenteditable], .dishes-scroll")) return;
      if (event.key === "ArrowDown") {
        if (card.dataset.gesture !== "vote" || state.room?.status === SECOND_ROUND) return;
        event.preventDefault();
        animateSwipeCommit("meh", () => applySwipeChoice("meh"));
        return;
      }
      event.preventDefault();
      accept(event.key === "ArrowRight");
    }, options);

    state.cancelSwipe = () => {
      controls.abort();
      if (!swipeAnimating) reset();
    };
  }

  function applySwipeChoice(choice) {
    const room = state.room;
    if (!room || !["voting", SECOND_ROUND].includes(room.status) || state.savingBallot || !validBallotChoice(room, choice)) return;
    const currentId = state.room.candidate_ids[state.swipeIndex];
    if (!currentId) return;
    state.swipeHistory.push({ index: state.swipeIndex, id: currentId, previous: state.draftVotes[currentId] });
    state.draftVotes[currentId] = choice;
    if (choice === "meh") shrinkMeh();
    const unmarked = nextUnmarkedIndex(state.room);
    state.swipeIndex = unmarked < state.room.candidate_ids.length ? unmarked : state.swipeIndex + 1;
    state.swipeMotion = choice;
    saveBallotDraft();
    const chosenButton = document.activeElement?.dataset.action === "swipe-choice";
    render();
    if (!state.editingVotesAfterSubmit && canSubmitBallot(state.room)) void submitMyVotes();
    if (chosenButton) {
      const next = document.querySelector(`[data-action="swipe-choice"][data-choice="${choice}"]`)
        || document.querySelector('[data-action="submit-votes"]');
      next?.focus({ preventScroll: true });
    }
  }

  // ============================================================
  // 事件委托绑定
  // ============================================================
  function bindEvents() {
    const app = document.getElementById("app");
    app.onclick = async (e) => {
      const btn = e.target.closest("[data-action]");
      if (!btn) return;
      const action = btn.dataset.action;
      lastPress = { action, key: pressKey(btn), time: performance.now() };

      if (action === "go-home") {
        const handOver = state.room?.host_id === state.profile.uid
          && Object.keys(state.room.participants || {}).some((id) => id !== state.profile.uid);
        if (state.room && !confirm(handOver ? "你是房主，离开后房主会转给下一位成员。确定离开吗？" : "确定离开当前房间返回首页吗？")) return;
        await leaveRoom();
      } else if (action === "open-modal") {
        state.activeModal = btn.dataset.modal;
        if (state.activeModal === "profile") {
          state.profileNameDraft = state.profile.name;
          state.profileAvatarDraft = state.profile.avatar;
          state.profileDietaryDraft = [...state.profile.dietary];
          state.profileShareTasteDraft = Boolean(state.profile.shareTaste);
        }
        render();
        document.querySelector(".window-close")?.focus({ preventScroll: true });
      } else if (action === "open-meal-review") {
        openMealReview(btn.dataset.id, btn.dataset.key);
      } else if (action === "set-review-rating" && state.reviewDraft) {
        state.reviewDraft.rating = Number(btn.dataset.rating);
        if (state.reviewDraft.rating === 1 && state.reviewDraft.preference === "normal") state.reviewDraft.preference = "avoid";
        if (state.reviewDraft.rating === 5 && state.reviewDraft.preference === "normal") state.reviewDraft.preference = "boost";
        render();
      } else if (action === "toggle-review-dish" && state.reviewDraft) {
        const dish = btn.dataset.dish;
        const kind = btn.dataset.kind;
        const liked = new Set(state.reviewDraft.likedDishes || []);
        const disliked = new Set(state.reviewDraft.dislikedDishes || []);
        if (kind === "good") {
          if (liked.has(dish)) liked.delete(dish);
          else { liked.add(dish); disliked.delete(dish); }
        } else {
          if (disliked.has(dish)) disliked.delete(dish);
          else { disliked.add(dish); liked.delete(dish); }
        }
        state.reviewDraft.likedDishes = [...liked];
        state.reviewDraft.dislikedDishes = [...disliked];
        render();
      } else if (action === "toggle-review-tag" && state.reviewDraft) {
        const tag = btn.dataset.tag;
        const tags = state.reviewDraft.tags || [];
        state.reviewDraft.tags = tags.includes(tag) ? tags.filter((t) => t !== tag) : [...tags, tag];
        render();
      } else if (action === "set-review-pref" && state.reviewDraft) {
        state.reviewDraft.preference = btn.dataset.pref;
        render();
      } else if (action === "delete-meal-review") {
        await deleteMealReview(btn.dataset.key);
      } else if (action === "set-meals-filter") {
        state.mealsFilter = btn.dataset.filter;
        render();
      } else if (action === "export-visits") {
        const blob = new Blob([JSON.stringify(readVisits(), null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "ucl-eat-my-reviews.json";
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 0);
        showToast("已导出个人评价备份！");
      } else if (action === "trigger-import-visits") {
        document.getElementById("import-visits-input")?.click();
      } else if (action === "restaurant-detail") {
        state.detailId = btn.dataset.id;
        state.activeModal = "restaurant-detail";
        render();
        document.querySelector(".window-close")?.focus({ preventScroll: true });
      } else if (action === "back-to-library" || action === "cancel-meal-review") {
        const nextModal = action === "back-to-library" ? "db" : state.reviewReturn;
        state.reviewDraft = null;
        closeModal(nextModal);
      } else if (action === "close-modal" || action === "backdrop-close") {
        if (action === "backdrop-close" && e.target !== btn) return;
        closeModal(null);
      } else if (action === "poke-mascot") {
        pokeHomeMascot();
      } else if (action === "dismiss-fortune") {
        state.mascot.fortune = null;
        render();
      } else if (action === "focus-join") {
        const joinInput = document.getElementById("join-code-input");
        joinInput?.scrollIntoView({ behavior: reducedMotion() ? "instant" : "smooth", block: "center" });
        joinInput?.focus({ preventScroll: true });
        triggerMascotExpr("wink", "填四位码进房！", 1100);
      } else if (action === "set-room-mode") {
        state.createForm.mode = btn.dataset.mode;
        render();
        if (btn.dataset.mode === "quick") triggerMascotExpr("wink", "快就对了！", 1100);
        else triggerMascotExpr("determined", "认真选！", 1100);
      } else if (action === "all-zones") {
        state.createForm.zones = ZONE_OPTIONS.map(({ id }) => id);
        render();
        triggerMascotExpr("star", "全城好店都来！", 1100);
      } else if (action === "set-taste-mode") {
        state.createForm.tasteMode = btn.dataset.value;
        render();
      } else if (action === "open-taste-wall") {
        state.seedDraft = [...(state.profile.seedCategories || [])];
        state.wallReturn = state.activeModal;
        state.activeModal = "taste-wall";
        render();
      } else if (action === "toggle-seed") {
        const id = btn.dataset.id;
        state.seedDraft = state.seedDraft.includes(id) ? state.seedDraft.filter((x) => x !== id) : [...state.seedDraft, id];
        btn.setAttribute("aria-pressed", String(state.seedDraft.includes(id)));
        updateSeedControls();
      } else if (action === "close-taste-wall") {
        const back = state.wallReturn;
        state.wallReturn = null;
        closeModal(back);
      } else if (action === "save-seeds") {
        if (!state.seedDraft.length) {
          showToast("至少选 1 类常吃的菜");
          return;
        }
        saveProfile({ seedCategories: state.seedDraft });
        const back = state.wallReturn;
        state.wallReturn = null;
        closeModal(back);
        showToast(`已记下 ${state.seedDraft.length} 类常吃的菜`);
        if (state.profile.shareTaste && state.room) await updateRoomProfile();
      } else if (action === "set-recent-policy") {
        state.createForm.recentPolicy = btn.dataset.value;
        render();
      } else if (action === "toggle-zone") {
        const zId = btn.dataset.id;
        const zCount = zoneCountFor(zId);
        const arr = state.createForm.zones;
        if (arr.includes(zId)) {
          if (arr.length > 1) {
            state.createForm.zones = arr.filter((x) => x !== zId);
            render();
            triggerMascotExpr("sad", `少了 ${zCount} 家…`, 1100);
          } else {
            showToast("至少保留一个觅食区域哦");
            triggerMascotExpr("nervous", "至少留一片区域呀", 1300);
          }
        } else {
          state.createForm.zones = [...arr, zId];
          render();
          triggerMascotExpr("wow", `多了 ${zCount} 家！`, 1100);
        }
      } else if (action === "set-budget") {
        state.createForm.maxBudget = Number(btn.dataset.val);
        render({ focus: `[data-action="set-budget"][data-val="${state.createForm.maxBudget}"]` });
      } else if (action === "set-deal-count") {
        state.customDealMode = false;
        state.createForm.dealCount = Number(btn.dataset.val);
        render();
      } else if (action === "enable-custom-deal") {
        state.customDealMode = true;
        if ([3, 4, 5].includes(state.createForm.dealCount)) state.createForm.dealCount = 6;
        render();
      } else if (action === "step-deal-count") {
        state.customDealMode = true;
        const next = Math.max(2, Math.min(15, state.createForm.dealCount + Number(btn.dataset.step)));
        state.createForm.dealCount = next;
        render();
      } else if (action === "toggle-exclude") {
        const cid = btn.dataset.id;
        const arr = state.createForm.excludedCuisines;
        state.createForm.excludedCuisines = arr.includes(cid) ? arr.filter((x) => x !== cid) : [...arr, cid];
        render();
      } else if (action === "toggle-flag") {
        const flag = btn.dataset.flag;
        state.createForm[flag] = !state.createForm[flag];
        render();
      } else if (action === "create-room") {
        await onCreateRoom();
      } else if (action === "join-room") {
        const inp = document.getElementById("join-code-input");
        await onJoinRoomByCode(inp ? inp.value : "");
      } else if (action === "copy-share-link" || action === "copy-place") {
        const text = btn.dataset.url || btn.dataset.text;
        try {
          await navigator.clipboard.writeText(text);
          showToast(action === "copy-place" ? "店名已复制" : "邀请链接已复制");
        } catch (_) {
          prompt("复制下方文字", text);
        }
      } else if (action === "start-full-screening") {
        await startFullScreening();
      } else if (action === "start-picking" || (action === "next-batch" && picksFirst(state.room))) {
        await startPicking();
      } else if (action === "start-shortlist" || action === "next-batch") {
        startShortlist();

      } else if (action === "start-guide") {
        if (state.activeModal) closeModal();
        window.EatGuide?.begin();
      } else if (action === "open-guide") {
        if (state.activeModal) closeModal();
        window.EatGuide?.replay();
      } else if (action === "toggle-draw-tweaks") {
        state.showDrawTweaks = !state.showDrawTweaks;
        render();
      } else if (action === "shake-open-case") {
        if (!state.draw || state.draw.pending || state.draw.synced) return;
        if (typeof DeviceMotionEvent !== "undefined" && typeof DeviceMotionEvent.requestPermission === "function") {
          try { await DeviceMotionEvent.requestPermission(); } catch (_) {}
        }
        navigator.vibrate?.(25);
        if (state.draw?.phase === "sealed") {
          state.draw.started = performance.now() - 600;
          triggerMascotExpr("wow", "开箱加速！", 1100);
        } else if (state.draw) {
          finishDraw();
        }
      } else if (action === "send-sticker") {
        await sendRoomReaction(state.room, btn.dataset.sticker);
      } else if (action === "toggle-case-sound") {
        state.caseMuted = !state.caseMuted;
        if (!state.caseMuted) ensureCaseAudio();
        btn.textContent = state.caseMuted ? "🔇 开启音效" : "🔊 关闭音效";
        btn.setAttribute("aria-pressed", String(!state.caseMuted));
      } else if (action === "show-draw-result") {
        finishDraw();
      } else if (action === "replay-draw") {
        prepareDraw(state.room, true);
        render({ scrollTop: true, focus: "#draw-title, .packing-skip" });
      } else if (action === "keep-candidate" || action === "skip-candidate") {
        const keep = action === "keep-candidate";
        const cid = btn.dataset.id;
        animateSwipeCommit(keep, () => reviewCandidate(cid, keep));
      } else if (action === "review-skipped") {
        state.shortlist.decisions = state.shortlist.decisions.filter(({ keep }) => keep);
        savePicker();
        render();
      } else if (action === "undo-shortlist") {
        state.shortlist.decisions.pop();
        savePicker();
        render();
        triggerMascotExpr("wow", "撤回一张！", 1000);
      } else if (action === "cancel-shortlist") {
        state.shortlist = null;
        render();
      } else if (action === "publish-shortlist") {
        await publishShortlist();
      } else if (action === "leave-room") {
        await leaveRoom();
      } else if (action === "force-advance") {
        await forceAdvance();
      } else if (action === "kick-member") {
        await kickMember(btn.dataset.uid);
      } else if (action === "sim-bot") {
        await simulateClassmateAction();
      } else if (action === "set-view-mode") {
        state.voteViewMode = btn.dataset.mode;
        if (state.voteViewMode === "swipe") {
          const unmarked = nextUnmarkedIndex(state.room);
          state.swipeIndex = unmarked < state.room.candidate_ids.length ? unmarked
            : (state.editingVotesAfterSubmit ? 0 : unmarked);
        }
        render({ focus: `[data-action="set-view-mode"][data-mode="${state.voteViewMode}"]` });
      } else if (action === "restart-swipe") {
        state.swipeIndex = 0;
        render();
      } else if (action === "swipe-choice") {
        const choice = btn.dataset.choice;
        animateSwipeCommit(choice, () => applySwipeChoice(choice));
      } else if (action === "swipe-undo") {
        const last = state.swipeHistory.pop();
        if (last) {
          if (last.previous) state.draftVotes[last.id] = last.previous;
          else delete state.draftVotes[last.id];
          state.swipeIndex = last.index;
          saveBallotDraft();
          render();
          triggerMascotExpr("wow", "撤回一张！", 1000);
        }
      } else if (action === "list-vote") {
        markBallot(btn.dataset.id, btn.dataset.choice);
      } else if (action === "next-unmarked") {
        const row = document.querySelector('.catalog-row[data-mark=""]');
        const control = row?.querySelector("button");
        if (control) {
          row.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
          control.focus({ preventScroll: true });
        } else {
          document.querySelector('[data-action="submit-votes"]')?.focus({ preventScroll: true });
        }
      } else if (action === "submit-votes") {
        await submitMyVotes();
      } else if (action === "edit-my-votes" && pickRound(state.room)) {
        state.editingVotesAfterSubmit = true;
        state.shortlist = null;
        render({ scrollTop: true });
      } else if (action === "edit-my-votes") {
        state.editingVotesAfterSubmit = true;
        if (["voting", SECOND_ROUND].includes(state.room.status)) state.voteViewMode = "list";
        state.swipeIndex = nextUnmarkedIndex(state.room);
        saveBallotDraft();
        render();

      } else if (action === "pick-avatar") {
        state.profileAvatarDraft = btn.dataset.avatar;
        render();
      } else if (action === "toggle-my-diet") {
        const did = btn.dataset.id;
        const list = state.profileDietaryDraft;
        state.profileDietaryDraft = list.includes(did) ? list.filter((x) => x !== did) : [...list, did];
        render();
      } else if (action === "save-profile") {
        const nameInp = document.getElementById("prof-name-input");
        const newName = (nameInp ? nameInp.value.trim() : "") || state.profile.name;
        saveProfile({
          name: newName,
          avatar: state.profileAvatarDraft || state.profile.avatar,
          dietary: state.profileDietaryDraft,
          shareTaste: state.profileShareTasteDraft
        });
        state.activeModal = null;
        showToast("个人设置已保存！");
        render();
        if (state.room) await updateRoomProfile();
      } else if (action === "add-new-rest") {
        const nameZh = document.getElementById("new-r-zh")?.value.trim();
        const nameEn = document.getElementById("new-r-en")?.value.trim() || nameZh;
        if (!nameZh) {
          showToast("请填写中文店名");
          return;
        }
        const zone = document.getElementById("new-r-zone")?.value || "ucl_walk";
        const cuisine = document.getElementById("new-r-cuisine")?.value || "chinese_stirfry";
        const cuisineOpt = CUISINE_OPTIONS.find((c) => c.id === cuisine);
        const cuisineLabel = cuisineOpt ? cuisineOpt.label.replace(/^[^\s]+\s*/, "") : "自定义餐厅";
        const menuRaw = Number(document.getElementById("new-r-menu")?.value);
        const menuAvg = Number.isFinite(menuRaw) && menuRaw > 0 ? menuRaw : 15;
        const scRaw = Number(document.getElementById("new-r-sc")?.value);
        const sc = Number.isFinite(scRaw) && scRaw >= 0 ? scRaw : 12.5;
        const dishRaw = document.getElementById("new-r-dish")?.value.trim() || "";
        const priceMatch = dishRaw.match(/£\s*(\d+(?:\.\d+)?)\s*$/);
        const dishPrice = priceMatch ? Number(priceMatch[1]) : menuAvg;
        const dishName = (priceMatch ? dishRaw.slice(0, priceMatch.index).trim() : dishRaw) || "店内招牌主菜";
        const dishImg = document.getElementById("new-r-dish-img")?.value.trim();
        const validImg = dishImg && dishImg.startsWith("https://") ? dishImg : "";
        const pros = document.getElementById("new-r-pros")?.value.trim() || "同学手动添加推荐好店";
        const cons = document.getElementById("new-r-cons")?.value.trim() || "";

        const newItem = {
          id: "custom_" + Date.now(),
          name: nameEn,
          nameZh,
          zone,
          area: zone === "ucl_walk" ? "学校步行圈" : zone === "chinatown_soho" ? "唐人街 / Soho" : "King's Cross",
          transportText: "手动添加店铺",
          cuisine,
          cuisineLabel,
          seatGroup5to6: "easy",
          cashOnly: false,
          queueLevel: "low",
          moodTags: cuisine === "noodles" ? ["noodles"] : [],
          dietary: {
            hasNonSpicy: Boolean(document.getElementById("new-r-non-spicy")?.checked),
            hasSeafoodFree: Boolean(document.getElementById("new-r-seafood-free")?.checked),
            hasBeefFree: Boolean(document.getElementById("new-r-beef-free")?.checked),
            halalOrPorkFree: Boolean(document.getElementById("new-r-halal")?.checked),
            vegetarianFriendly: Boolean(document.getElementById("new-r-veg")?.checked)
          },
          menuEvidence: {
            checked: "手填参考",
            manual: true,
            service: { pct: sc, label: sc > 0 ? `${sc}%` : "免服务费" }
          },
          signatureDishes: [{ name: dishName, price: dishPrice, main: true, ...(validImg && { photo: { url: validImg } }) }],
          pros,
          cons,
          summary: `${nameZh}（手填主菜参考价 £${dishPrice}，未核验）`,
          links: {
            googleMaps: "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(nameEn + " London"),
            xiaohongshu: "https://www.xiaohongshu.com/search_result?keyword=" + encodeURIComponent("伦敦 " + nameZh),
            baimi: "https://www.google.com/search?q=" + encodeURIComponent(nameEn + " London 点评")
          }
        };
        state.restaurants.unshift(newItem);
        persistCustomRestaurants();
        showToast("已添加新餐厅！");
        render();
      } else if (action === "delete-rest") {
        const targetId = btn.dataset.id;
        state.restaurants = state.restaurants.filter((x) => x.id !== targetId);
        persistCustomRestaurants();
        render();
      } else if (action === "reset-custom-db") {
        localStorage.removeItem(CUSTOM_RESTS_KEY);
        await loadRestaurants();
        showToast(`已恢复默认 ${state.restaurants.length} 家餐厅库`);
        render();
      } else if (action === "export-json") {
        const blob = new Blob([JSON.stringify(state.restaurants, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "restaurants.json";
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 0);
        showToast("已导出最新 restaurants.json！");
      }
    };
  }

  // 启动入口：支持直接点微信群链接 #room=XXXX 自动进房
  async function bootstrap() {
    const app = document.getElementById("app");
    app.addEventListener("error", handleDishImgError, true);
    app.addEventListener("toggle", (event) => {
      const details = event.target;
      if (details.matches?.(".setup-advanced") && details.isConnected) {
        state.showAdvanced = details.open;
        return;
      }
      if (!details.matches?.("[data-details-id]") || !details.open) return;
      const content = details.querySelector("div");
      if (!content.childElementCount) content.innerHTML = renderRestaurantCardInner(getRestaurantById(details.dataset.detailsId), "", true);
    }, true);
    app.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && event.target.id === "join-code-input") void onJoinRoomByCode(event.target.value);
    });
    document.addEventListener("load", (event) => {
      const img = event.target;
      if (img.tagName === "IMG" && img.closest?.(".result-hero-photo") && img.naturalWidth < 520)
        img.closest(".result-hero-photo").classList.add("is-lowres");
    }, true);
    document.addEventListener("error", (event) => {
      const img = event.target;
      if (img.tagName !== "IMG") return;
      const hero = img.closest?.(".result-hero-photo");
      if (hero) hero.classList.add("is-broken");
      const dish = img.closest?.(".dish-photo");
      if (dish) dish.classList.add("is-broken");
    }, true);
    let sheetDrag = null;
    document.addEventListener("pointerdown", (event) => {
      const sheet = event.target.closest?.(".modal-sheet");
      if (!sheet || !matchMedia("(max-width: 640px)").matches || event.target.closest("input, textarea, select, button, a")) return;
      const fromTop = event.clientY - sheet.getBoundingClientRect().top;
      if (sheet.scrollTop > 0 && fromTop > 56) return;
      sheetDrag = { sheet, id: event.pointerId, y: event.clientY, t: performance.now(), dy: 0, v: 0, active: false };
    }, true);
    document.addEventListener("pointermove", (event) => {
      if (!sheetDrag || event.pointerId !== sheetDrag.id) return;
      const dy = event.clientY - sheetDrag.y;
      if (!sheetDrag.active) {
        if (dy < 8) { if (dy < -4) sheetDrag = null; return; }
        sheetDrag.active = true;
        sheetDrag.sheet.classList.add("is-dragging");
        getSelection()?.removeAllRanges();
      }
      const now = performance.now();
      sheetDrag.v = (dy - sheetDrag.dy) / Math.max(1, now - sheetDrag.t);
      sheetDrag.t = now;
      sheetDrag.dy = dy;
      sheetDrag.sheet.style.setProperty("--sheet-y", `${Math.max(0, dy)}px`);
      const backdrop = sheetDrag.sheet.closest(".modal-backdrop");
      if (backdrop) backdrop.style.opacity = String(Math.max(0.35, 1 - dy / 600));
    }, true);
    const endSheetDrag = () => {
      const drag = sheetDrag;
      sheetDrag = null;
      if (!drag?.active) return;
      const { sheet } = drag;
      const backdrop = sheet.closest(".modal-backdrop");
      sheet.classList.remove("is-dragging");
      if (drag.dy > sheet.offsetHeight * 0.28 || drag.v > 0.6) {
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
        return;
      }
      sheet.classList.add("is-settling");
      sheet.style.setProperty("--sheet-y", "0px");
      if (backdrop) backdrop.style.opacity = "";
      sheet.addEventListener("transitionend", () => { sheet.classList.remove("is-settling"); sheet.style.removeProperty("--sheet-y"); }, { once: true });
    };
    document.addEventListener("pointerup", endSheetDrag, true);
    document.addEventListener("pointercancel", endSheetDrag, true);
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && state.activeModal && !event.defaultPrevented) {
        const nextModal = state.activeModal === "meal-review" ? state.reviewReturn
          : state.activeModal === "restaurant-detail" ? "db"
          : state.activeModal === "taste-wall" ? state.wallReturn : null;
        if (state.activeModal === "meal-review") state.reviewDraft = null;
        if (state.activeModal === "taste-wall") state.wallReturn = null;
        closeModal(nextModal);
      }
    });
    app.addEventListener("input", (event) => {
      const field = event.target;
      if (field.id === "prof-name-input") state.profileNameDraft = field.value;
      if (field.id === "share-taste") state.profileShareTasteDraft = field.checked;
      if (field.id === "custom-deal-input") {
        const parsed = Math.round(Number(field.value));
        if (Number.isInteger(parsed) && parsed >= 2 && parsed <= 15) {
          state.createForm.dealCount = parsed;
          const previewPoolCount = filterEligibleRestaurants({
            filters: state.createForm,
            participants: { [state.profile.uid]: state.profile }
          }).length;
          const createBtn = app.querySelector('[data-action="create-room"]');
          if (createBtn) createBtn.disabled = previewPoolCount === 0;
          const note = app.querySelector("[data-candidate-note]");
          if (note) note.textContent = previewPoolCount === 0 ? "没有符合条件的餐厅"
            : previewPoolCount < parsed ? `最多可放 ${previewPoolCount} 家`
              : state.createForm.maxBudget ? "价格待核的店未计入" : "";
        }
      }
      if (field.id === "library-search") {
        const query = field.value.toLowerCase().trim();
        app.querySelectorAll("[data-library-name]").forEach((row) => {
          row.hidden = !row.dataset.libraryName.toLowerCase().includes(query);
        });
      }
      if (field.id === "meal-picker-search") {
        const query = field.value.toLowerCase().trim();
        app.querySelectorAll("[data-picker-name]").forEach((row) => {
          row.hidden = !row.dataset.pickerName.toLowerCase().includes(query);
        });
      }
      if (field.id === "draw-duration-range") {
        const ms = Math.max(2000, Math.min(8000, Number(field.value) || 5000));
        state.drawDurationMs = ms;
        const label = app.querySelector("[data-draw-dur-val]");
        if (label) label.textContent = (ms / 1000).toFixed(1);
      }
      if (field.form?.id === "meal-review-form" && state.reviewDraft) {
        state.reviewDraft = { ...state.reviewDraft, [field.name]: field.value };
      }
    });
    app.addEventListener("change", async (event) => {
      const input = event.target;
      if (input.id === "force-gold-toggle") {
        state.forceGoldTicket = Boolean(input.checked);
        render();
        return;
      }
      if (input.id !== "import-visits-input" || !input.files?.[0]) return;
      try {
        const text = await input.files[0].text();
        const imported = JSON.parse(text);
        if (!Array.isArray(imported)) throw new Error("invalid");
        const map = new Map(readVisits().map((v) => [v.key, v]));
        for (const item of imported) {
          if (item?.key && item?.id) map.set(item.key, item);
        }
        writeVisits([...map.values()]);
        render();
        showToast(`已导入恢复 ${map.size} 条用餐记录`);
        if (state.profile.shareTaste && state.room) await updateRoomProfile();
      } catch (_) {
        showToast("备份文件格式不正确");
      }
    });
    app.addEventListener("submit", (event) => {
      if (event.target.id !== "meal-review-form") return;
      event.preventDefault();
      void saveMealReview();
    });
    let lastAccel = null;
    let lastShakeAt = 0;
    window.addEventListener("devicemotion", (event) => {
      if (!state.draw || state.draw.pending || state.draw.synced) return;
      const acc = event.accelerationIncludingGravity;
      if (!acc || acc.x == null) return;
      if (lastAccel) {
        const delta = Math.abs(acc.x - lastAccel.x) + Math.abs(acc.y - lastAccel.y) + Math.abs(acc.z - lastAccel.z);
        const now = Date.now();
        if (delta > 23 && now - lastShakeAt > 1100) {
          lastShakeAt = now;
          navigator.vibrate?.(30);
          if (state.draw.phase === "sealed") {
            state.draw.started = performance.now() - 600;
            triggerMascotExpr("star", "摇开啦！", 1200);
          } else if (state.draw.phase === "rolling") {
            finishDraw();
          }
        }
      }
      lastAccel = { x: acc.x, y: acc.y, z: acc.z };
    }, { passive: true });
    let scrollFrame = 0;
    const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
    window.addEventListener("scroll", () => {
      if (reducedMotion.matches || scrollFrame) return;
      scrollFrame = requestAnimationFrame(() => {
        scrollFrame = 0;
        document.body.style.setProperty("--grid-offset", `${Math.round(window.scrollY * 0.65) % 22}px`);
      });
    }, { passive: true });
    const catalogReady = loadRestaurants();
    const match = location.hash.match(/^#room=([A-Za-z0-9]+)$/);
    if (match && /^(?:[0-9]{4}|[a-f0-9]{16})$/i.test(match[1])) {
      await onJoinRoomByCode(match[1], catalogReady);
    } else {
      await catalogReady;
      if (location.hash === "#restaurants") state.activeModal = "db";
      render();
    }
  }

  bootstrap();
})();
