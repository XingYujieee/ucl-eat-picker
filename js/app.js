// ============================================================
// UCL 饭局盲投拍板器 - 主交互逻辑
// 涵盖：个人本地忌口记忆、动态人数进房、3-5家随机发牌、
// 默认单张左右滑卡 + 列表对比切换、全员交集随机拍板、可视化餐厅编辑器
// ============================================================

(function () {
  const PROFILE_KEY = "ucl_eat_user_profile_v1";
  const CUSTOM_RESTS_KEY = "ucl_eat_custom_restaurants_v1";
  const BALLOT_KEY = "ucl_eat_ballot_";
  const QUICK_HISTORY_KEY = "ucl_eat_quick_history_v1";
  const VISITS_KEY = "ucl_eat_meals_v1";
  const BALLOT_STAGES = new Set(["voting", "screening", "final_voting"]);

  const AVATARS = ["🦊", "🐼", "🐱", "🐶", "🐰", "🐨", "🐯", "🐸", "🦉", "🐧"];

  const DIETARY_OPTIONS = [
    { id: "no_spicy", label: "🌶️ 不吃辣", check: (d) => d.hasNonSpicy !== false },
    { id: "no_seafood", label: "🦐 海鲜过敏", check: (d) => d.hasSeafoodFree !== false },
    { id: "no_beef", label: "🐄 不吃牛肉", check: (d) => d.hasBeefFree !== false },
    { id: "halal_no_pork", label: "🕌 清真 / 不吃猪肉", check: (d) => d.halalOrPorkFree === true },
    { id: "vegetarian", label: "🥗 素食友好", check: (d) => d.vegetarianFriendly !== false }
  ];

  const ZONE_OPTIONS = [
    { id: "ucl_walk", label: "🏫 UCL 周边步行圈" },
    { id: "chinatown_soho", label: "🏮 Chinatown / Soho" },
    { id: "kings_cross", label: "🚉 King's Cross" }
  ];

  const CUISINE_OPTIONS = [
    { id: "noodles", label: "🍜 粉面" },
    { id: "chinese_stirfry", label: "🥢 中式炒菜/烧腊/点心" },
    { id: "japanese", label: "🍣 日料" },
    { id: "korean", label: "🥘 韩餐" },
    { id: "southeast_asian", label: "🥥 东南亚/咖喱" },
    { id: "western", label: "🍕 西式披萨/汉堡/意面" }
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
    draftVotes: {}, // { [restId]: 'like' | 'pass' }
    editingVotesAfterSubmit: false,
    savingBallot: false,
    joiningRoom: false,
    showAdvanced: false,
    profileNameDraft: "",
    profileShareTasteDraft: false,
    swipeMotion: null,
    cancelSwipe: null,
    activeModal: null,
    reviewDraft: null,
    reviewReturn: null,
    detailId: null,
    toast: null,
    resultMotion: false,
    shortlist: null,
    draw: null,
    drawFrame: 0,
    createForm: {
      zones: ["ucl_walk"], // 默认勾选 UCL 步行圈，用户可自由改
      maxBudget: 0,        // 0 = 不限
      mode: "quick",
      dealCount: 3,
      recentPolicy: "fresh",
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

  function showToast(msg) {
    state.toast?.remove();
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = msg;
    state.toast = el;
    document.querySelector(".toast-slot")?.append(el);
    setTimeout(() => {
      if (state.toast !== el) return;
      state.toast = null;
      el.remove();
    }, 2900);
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

  function personalTaste() {
    return window.EatTaste.learnTaste(readVisits(), state.restaurants);
  }

  function roomTastes(room) {
    const profiles = [personalTaste(), ...Object.values(room.participants || {})
      .filter((member) => member.uid !== state.profile.uid).map((member) => member.taste || {})];
    return profiles.filter((profile) => Object.values(profile).some(Boolean));
  }

  function rememberResult(room) {
    const id = room.result?.winnerId;
    const key = room.room_code + "/" + room.round;
    if (!id || room.status !== "revealed") return;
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
    const previous = readVisits().find((visit) => visit.key === key);
    const roomVisit = key && state.room?.status === "revealed" ? currentRoomVisit(state.room) : null;
    state.reviewDraft = previous || (roomVisit?.id === id ? roomVisit : null) || {
      key: "visit/" + crypto.randomUUID(), id, date: new Date().toISOString()
    };
    state.reviewReturn = state.activeModal;
    state.activeModal = "meal-review";
    render();
    document.querySelector("#meal-rating")?.focus({ preventScroll: true });
  }

  async function saveMealReview() {
    const draft = state.reviewDraft;
    const form = document.getElementById("meal-review-form");
    const rating = Number(form.elements.rating.value);
    if (!form.reportValidity() || !Number.isInteger(rating) || rating < 1 || rating > 5) return;
    const saved = {
      ...draft, rating,
      dish: form.elements.dish.value.trim(),
      note: form.elements.note.value.trim(),
      updated: new Date().toISOString()
    };
    try { writeVisits([saved, ...readVisits().filter((visit) => visit.key !== saved.key)]); }
    catch (_) { showToast("此浏览器无法保存评价，请检查存储空间。"); return; }
    state.activeModal = state.reviewReturn;
    state.reviewDraft = null;
    render();
    showToast("餐后评价已保存 · 下次可按口味推荐");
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

  async function loadRestaurants() {
    let baseList = [];
    try {
      const resp = await fetch("./data/restaurants.json?v=" + Date.now());
      baseList = await resp.json();
    } catch (err) {
      console.error("加载 restaurants.json 失败:", err);
    }
    state.baseRestaurants = baseList;
    try {
      const customRaw = localStorage.getItem(CUSTOM_RESTS_KEY);
      if (customRaw) {
        const parsed = JSON.parse(customRaw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const replacements = new Map(baseList.map((restaurant) => [restaurant.id, restaurant]));
          state.restaurants = parsed.map((restaurant) => replacements.get(restaurant.id) || restaurant);
          return;
        }
      }
    } catch (_) {}
    state.restaurants = baseList;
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
    const configured = Number(room.filters?.dealCount);
    return [3, 4, 5].includes(configured) ? configured : 3;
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

  // 计算盲投结算结果（全员未删交集优先 + 随机抽选 1 家）
  function computeRoomResult(room) {
    const candidateIds = room.candidate_ids || [];
    const votesByUser = room.votes || {};
    const voterIds = Object.keys(votesByUser);

    const stats = candidateIds.map((rid) => {
      let likeCount = 0;
      let passCount = 0;
      voterIds.forEach((uid) => {
        const v = (votesByUser[uid] || {})[rid];
        if (v === "pass") passCount += 1;
        else if (v === "like") likeCount += 1;
      });
      return { id: rid, likeCount, passCount };
    });

    // 全员未删且至少有1票认可的交集池
    const survivors = stats.filter((s) => s.passCount === 0 && s.likeCount > 0);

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

    // 0 家全员交集：按被删最少、喜欢最多排序给一个妥协参考，主推“换一批”
    const sorted = [...stats].sort((a, b) => a.passCount - b.passCount || b.likeCount - a.likeCount);
    return {
      mode: "no_intersection",
      winnerId: null,
      compromiseId: sorted[0] ? sorted[0].id : null,
      survivorIds: [],
      stats
    };
  }

  function advanceLocalRoom(room) {
    if (room.status === "final_voting") {
      const votes = Object.values(room.votes);
      const stats = room.candidate_ids.map((id) => ({
        id, likeCount: votes.filter((vote) => vote.choice === id).length
      })).sort((a, b) => b.likeCount - a.likeCount);
      const topIds = stats.filter((item) => item.likeCount === stats[0].likeCount).map(({ id }) => id);
      room.result = {
        mode: topIds.length === 1 ? "favorite" : "favorite_tie",
        ...chooseFrom(topIds),
        survivorIds: topIds,
        stats
      };
    } else {
      room.result = computeRoomResult(room);
      if (room.status === "screening" && room.result.survivorIds.length > 1) {
        room.status = "final_voting";
        room.round += 1;
        room.candidate_ids = room.result.survivorIds;
        room.votes = {};
        room.result = null;
        return;
      }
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
        editing: state.editingVotesAfterSubmit
      }));
    } catch (_) {}
  }

  function loadBallotDraft(room) {
    let stored;
    try { stored = JSON.parse(localStorage.getItem(ballotKey(room))); } catch (_) {}
    state.draftVotes = stored?.votes || { ...room.votes?.[state.profile.uid] };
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
    const sameStage = nextRoom.round === current.round && nextRoom.status === current.status;
    state.room = nextRoom;
    if (!sameStage) {
      try { localStorage.removeItem(ballotKey(current)); } catch (_) {}
      state.shortlist = null;
      loadBallotDraft(nextRoom);
      cancelDraw();
      if (nextRoom.status === "revealed") {
        rememberResult(nextRoom);
        if (nextRoom.result?.draw) prepareDraw(nextRoom);
        else state.resultMotion = true;
      }
    } else if (fromSubscription && BALLOT_STAGES.has(nextRoom.status)) {
      const ownBallotChanged = Boolean(current.votes?.[state.profile.uid]) !== Boolean(nextRoom.votes?.[state.profile.uid]);
      const progress = document.getElementById("ballot-progress");
      if (progress && !ownBallotChanged) {
        progress.innerHTML = ballotProgressContent(nextRoom);
        return;
      }
    }
    render();
    if (!sameStage) window.scrollTo(0, 0);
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
      filters: { ...state.createForm },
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
  async function onJoinRoomByCode(codeInput) {
    if (state.joiningRoom) return;
    const code = String(codeInput || "").trim().toLowerCase();
    if (!code) {
      showToast("请输入房间号");
      return;
    }
    state.joiningRoom = true;
    try {
      const updated = await sync.mutateRoom(code, (r) => {
        r.participants = r.participants || {};
        if (r.status === "final_voting" && !r.participants[state.profile.uid]) {
          throw new Error("初筛已结束，当前只有初筛成员可以参加最终投票。");
        }
        r.participants[state.profile.uid] = roomParticipant();
        return r;
      }, { name: "join", payload: roomParticipant() });
      enterRoomSession(updated);
      return true;
    } catch (err) {
      showToast(err.message);
      return false;
    } finally {
      state.joiningRoom = false;
    }
  }

  function enterRoomSession(roomData) {
    state.room = roomData;
    state.screen = "room";
    rememberResult(roomData);
    loadBallotDraft(roomData);

    const nextHash = "#room=" + roomData.room_code;
    if (location.hash !== nextHash) {
      history.replaceState(null, "", nextHash);
    }

    sync.subscribe(roomData.room_code, (incoming) => {
      if (incoming.revision != null && incoming.revision <= state.room?.revision) return;
      handleIncomingRoomState(incoming, true);
    });
    render();
    window.scrollTo(0, 0);
  }

  async function leaveRoom() {
    const room = state.room;
    if (room && room.host_id !== state.profile.uid) {
      try {
        await sync.mutateRoom(room.room_code, (latest) => {
          delete latest.participants[state.profile.uid];
          if (latest.status !== "revealed") delete latest.votes[state.profile.uid];
          if (BALLOT_STAGES.has(latest.status) && Object.keys(latest.participants).every((id) => latest.votes[id])) {
            advanceLocalRoom(latest);
          }
          return latest;
        }, { name: "leave" });
      } catch (err) {
        showToast(err.message);
      }
    }
    sync.unsubscribe();
    cancelDraw();
    state.room = null;
    state.shortlist = null;
    state.screen = "home";
    history.replaceState(null, "", location.pathname + location.search);
    render();
    window.scrollTo(0, 0);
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
    const ids = profiles.length ? window.EatTaste.orderByTaste(eligible, profiles,
      () => (randomTicket(0x100000000).ticket + 0.5) / 0x100000000) : shuffleIds(eligible);
    const pure = policy === "random";
    const eligibleIds = new Set(ids);
    const recent = new Set(readQuickHistory().filter((id) => eligibleIds.has(id))
      .slice(0, Math.max(0, Math.min(2 * target, eligible.length - target))));
    const past = new Set([...(room.seen_ids || []), ...(room.candidate_ids || [])]);
    state.shortlist = {
      order: pure ? ids : [
        ...ids.filter((id) => !past.has(id) && !recent.has(id)),
        ...ids.filter((id) => !past.has(id) && recent.has(id)),
        ...ids.filter((id) => past.has(id))
      ],
      decisions: [],
      tasteCount: profiles.length,
      publishing: false
    };
    recordQuickExposure(getShortlist(room).next);
    render();
  }

  function getShortlist(room) {
    const draft = state.shortlist;
    const eligible = new Set(filterEligibleRestaurants(room).map((restaurant) => restaurant.id));
    const considered = new Set(draft.decisions.map(({ id }) => id));
    const kept = draft.decisions.filter(({ id, keep }) => keep && eligible.has(id)).map(({ id }) => id);
    const order = [...draft.order, ...[...eligible].filter((id) => !draft.order.includes(id))];
    const next = order.find((id) => eligible.has(id) && !considered.has(id));
    return { target: shortlistTarget(room), kept, next, eligibleCount: eligible.size };
  }

  function reviewCandidate(id, keep) {
    if (!state.shortlist || state.shortlist.publishing) return;
    const shortlist = getShortlist(state.room);
    if (id !== shortlist.next || shortlist.kept.length >= shortlist.target) return;
    state.shortlist.decisions.push({ id, keep });
    const updated = getShortlist(state.room);
    if (updated.kept.length < updated.target) recordQuickExposure(updated.next);
    state.shortlist.motion = keep ? "kept" : "skipped";
    const action = document.activeElement?.dataset.action;
    render();
    if (action && ["keep-candidate", "skip-candidate"].includes(action)) {
      const next = document.querySelector(`[data-action="${action}"]`)
        || document.querySelector('[data-action="publish-shortlist"]');
      next?.focus({ preventScroll: true });
    }
  }

  async function publishShortlist() {
    const draft = state.shortlist;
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
    const final = room.status === "final_voting";
    const votes = final ? { choice: state.draftVotes.choice }
      : Object.fromEntries(room.candidate_ids.map((id) => [id, state.draftVotes[id]]));
    if (final ? !room.candidate_ids.includes(votes.choice) : Object.values(votes).some((choice) => !choice)) {
      showToast(final ? "请选一家最想去的餐厅。" : "请给每家餐厅标记一个选择。");
      return;
    }
    state.savingBallot = true;
    updateBallotControls();

    try {
      const updated = await sync.mutateRoom(room.room_code, (r) => {
        if (r.round !== room.round || r.status !== room.status) throw new Error("本轮已结束，请查看最新房间状态。");
        r.votes[state.profile.uid] = votes;
        if (Object.keys(r.participants).every((id) => r.votes[id])) advanceLocalRoom(r);
        return r;
      }, { name: "vote", payload: { round: room.round, votes } });
      try { localStorage.removeItem(ballotKey(room)); } catch (_) {}
      if (state.room?.room_code === room.room_code && state.room.round === room.round) {
        state.editingVotesAfterSubmit = false;
        state.savingBallot = false;
        saveBallotDraft();
        showToast(room.status === "screening" ? "初筛已提交" : "投票已提交");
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

  // 房主不等未点完的人，提前开奖
  async function forceRevealNow() {
    if (!state.room || state.room.status === "screening") return;
    try {
      const updated = await sync.mutateRoom(state.room.room_code, (r) => {
        if (Object.keys(r.votes || {}).length === 0) {
          throw new Error("还没有任何同学提交盲投哦！");
        }
        advanceLocalRoom(r);
        return r;
      }, { name: "reveal", payload: { round: state.room.round } });
      handleIncomingRoomState(updated);
    } catch (err) {
      showToast(err.message);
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
        r.votes[botId] = r.status === "final_voting" ? { choice: r.candidate_ids[0] }
          : Object.fromEntries(r.candidate_ids.map((cid, index) => [
            cid, index === 0 || Math.random() < 0.72 ? "like" : "pass"
          ]));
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
  function renderRestaurantCardInner(r, extraFooterHtml = "") {
    if (!r) return `<div class="panel">餐厅数据缺失</div>`;

    const seatMap = {
      easy: `<span class="badge good">👥 5-6人大桌友好</span>`,
      medium: `<span class="badge">🪑 饭点可能拼桌</span>`,
      hard: `<span class="badge warn">⚠️ 窄位/吧台为主(人多慎选)</span>`
    };
    const queueMap = {
      low: `<span class="badge good">⚡ 基本免排队</span>`,
      medium: `<span class="badge">⏳ 饭点小排10min</span>`,
      high: `<span class="badge warn">🔥 排队王(赶课慎去)</span>`
    };

    const mains = mainPriceRange(r);
    const evidence = r.menuEvidence;
    const surcharge = evidence?.service;
    const menuDishes = r.signatureDishes || [];
    const dishesHtml = [...menuDishes.filter((dish) => dish.photo?.url),
      ...menuDishes.filter((dish) => !dish.photo?.url)].map((dish) => `
      <div class="dish-card ${dish.photo?.url ? "has-photo" : ""}">
        ${dish.photo?.url ? `<figure class="dish-photo">
          <img class="dish-img" src="${escapeHtml(dish.photo.url)}" alt="${escapeHtml(dish.name)}" loading="lazy" draggable="false">
          ${dish.photo.source ? `<figcaption>${externalLink("菜图出处 ↗", dish.photo.source, "photo-source")}</figcaption>` : ""}
        </figure>` : ""}
        <div class="dish-info">
          <div class="dish-title">${escapeHtml(dish.name)}</div>
          ${Number.isFinite(dish.price) ? `<div class="dish-price">${pounds(dish.price)}</div>` : ""}
        </div>
      </div>`).join("");

    const voteState = state.draftVotes[r.id];
    const stateCls = voteState === "pass" ? "vote-pass" : voteState === "like" ? "vote-like" : "";

    return `
      <div class="rest-card ${stateCls}">
        <div class="rest-header">
          <div>
            <h3 class="rest-name-zh">${escapeHtml(r.nameZh || r.name)}</h3>
            <p class="rest-name-en">${escapeHtml(r.name)} · ${escapeHtml(r.cuisineLabel)}</p>
          </div>
          <div class="rating-badge">⭐ ${r.rating.toFixed(1)}</div>
        </div>
        ${r.unavailable ? `<p class="availability-note">${escapeHtml(r.statusNote || "这家店已暂停推荐。")}</p>` : ""}

        <div class="meta-badges">
          <span class="badge loc">📍 ${escapeHtml(r.area)} (${escapeHtml(r.transportText)})</span>
          ${seatMap[r.seatGroup5to6] || ""}
          ${queueMap[r.queueLevel] || ""}
          ${r.cashOnly ? `<span class="badge warn">💴 Cash Only 只收现金</span>` : ""}
        </div>

        ${evidence && (mains || surcharge) ? `<div class="price-strip">
          <div><div class="price-cell-label">${evidence.scope ? escapeHtml(evidence.scope) : "已核主菜样本"}</div><div class="price-cell-val">${formatRange(mains)}</div></div>
          <div><div class="price-cell-label">服务费</div><div class="price-cell-val">${surcharge ? escapeHtml(surcharge.label) : "待核"}</div></div>
          <div><div class="price-cell-label">主菜含费参考</div><div class="price-cell-val highlight">${mains && Number.isFinite(surcharge?.pct)
            ? formatRange(mains, 1 + surcharge.pct / 100) : "按账单"}</div></div>
        </div>` : '<p class="menu-note">门店价格待核 · 可查看菜单</p>'}

        ${dishesHtml ? `<section class="menu-section">
          <div class="menu-section-header"><h4>招牌菜与推荐菜</h4>
            ${evidence ? externalLink(`核价来源 · ${escapeHtml(evidence.checked)}`, evidence.source, "menu-source") : ""}</div>
          <div class="dishes-scroll">${dishesHtml}</div>
        </section>` : ""}

        <!-- 预整理红黑榜与综合评价 -->
        <div class="reviews-box">
          <p class="rev-line"><span class="rev-tag pro">👍 红榜好评:</span>${escapeHtml(r.pros)}</p>
          <p class="rev-line"><span class="rev-tag con">💣 黑榜避雷:</span>${escapeHtml(r.cons)}</p>
          <p class="rev-summary"><strong>编辑笔记</strong> ${escapeHtml(r.summary)}</p>
        </div>

        <!-- 多平台原链接直达 -->
        <div class="ext-links">
          ${externalLink("Google 地图", r.links?.googleMaps)}
          ${externalLink("官网 / 菜单", r.links?.menu)}
          ${externalLink("搜菜单和评价", r.links?.reviews || r.links?.baimi)}
          ${externalLink("搜小红书", r.links?.xiaohongshu)}
          <button type="button" class="plain-action copy-place" data-action="copy-place"
            data-text="${escapeHtml([r.name, r.area, "London"].filter(Boolean).join(" "))}">复制店名</button>
        </div>

        ${extraFooterHtml}
      </div>
    `;
  }

  // ============================================================
  // 视图渲染总控
  // ============================================================
  function render() {
    const app = document.getElementById("app");
    if (!app) return;
    state.cancelSwipe?.();
    state.cancelSwipe = null;

    app.innerHTML = `
      <header class="topbar">
        <button class="brand" data-action="go-home" aria-label="UCL 今天吃啥首页">
          <span class="brand-badge">UCL</span>
          <span class="brand-title">今天吃啥</span>
        </button>
        <div class="topbar-actions">
          <span class="connection-label ${sync.isCloudMode() ? "online" : ""}">${sync.isCloudMode() ? "联机模式" : "本地体验"}</span>
          <button class="icon-pill" data-action="open-modal" data-modal="profile">
            ${escapeHtml(state.profile.avatar)} ${escapeHtml(state.profile.name)}
            ${state.profile.dietary.length ? `(${state.profile.dietary.length}忌口)` : ""}
          </button>
        </div>
      </header>
      <div class="toast-slot" role="status" aria-live="polite"></div>
      <main id="main-view" class="${state.screen === "room" ? "room-workspace" : "home-workspace"}">
        ${state.screen === "room" && state.room ? renderRoomScreen() : renderHomeScreen()}
      </main>
      ${renderModal()}
    `;

    if (state.toast) app.querySelector(".toast-slot").append(state.toast);
    bindEvents();
    bindSwipeGesture();
    state.swipeMotion = null;
    state.resultMotion = false;
    if (state.shortlist) state.shortlist.motion = null;
    if (state.draw) animateDraw();
  }

  function renderHomeScreen() {
    const f = state.createForm;
    const previewPoolCount = filterEligibleRestaurants({
      filters: f,
      participants: { [state.profile.uid]: state.profile }
    }).length;

    return `
      <div class="home-heading">
        <div>
          <h1>今天吃<span>啥？</span></h1>
          <p>朋友到齐，选一家大家愿意去的。</p>
        </div>
        <div class="heading-note"><strong>${roomRestaurants().filter((restaurant) => !restaurant.unavailable).length}</strong><span>家可选餐厅</span></div>
      </div>
      <div class="home-layout">
      <section class="panel filter-window">
        <div class="window-bar"><h2>开一局饭局</h2></div>
        <div class="window-body">
        <div class="mode-picker" aria-label="选店方式">
          <button class="mode-option" type="button" data-action="set-room-mode" data-mode="quick" aria-pressed="${f.mode === "quick"}">
            <strong>快速盲投</strong><small>房主先确认 3–5 家，再一起投</small>
          </button>
          <button class="mode-option" type="button" data-action="set-room-mode" data-mode="full" aria-pressed="${f.mode === "full"}">
            <strong>完整筛选</strong><small>全员过一遍，再从共同保留的店里选</small>
          </button>
        </div>

        <div class="section-label">
          <span>觅食区域</span>
          <span class="section-hint">可多选</span>
        </div>
        <div class="chip-group">
          <button type="button" class="chip ${f.zones.length === ZONE_OPTIONS.length ? "active" : ""}"
                  data-action="all-zones" aria-pressed="${f.zones.length === ZONE_OPTIONS.length}">全部区域</button>
          ${ZONE_OPTIONS.map(
            (z) => `
            <button type="button" class="chip ${f.zones.includes(z.id) ? "active" : ""}"
                    data-action="toggle-zone" data-id="${z.id}">${z.label}</button>`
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
                      data-action="set-budget" data-val="${b.val}">${b.text}</button>`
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
          ${f.recentPolicy === "taste" ? '<p class="panel-sub taste-help">参考你的餐后评分和同桌自愿分享的口味倾向。最后开奖仍是等概率抽签。</p>' : ""}` : ""}
        </details>

        ${f.mode === "quick" ? `<div class="section-label">
          <span>每轮确认几家</span>
        </div>
        <div class="chip-group" style="margin-bottom: 18px;">
          ${[3, 4, 5]
            .map(
              (n) => `
              <button type="button" class="chip ${f.dealCount === n ? "active" : ""}"
                      data-action="set-deal-count" data-val="${n}">${n} 家</button>`
            )
            .join("")}
        </div>` : ""}

        <div class="create-footer">
          <span>${previewPoolCount} 家符合条件${f.maxBudget ? " · 价格待核的店未计入" : ""}</span>
          <button class="btn btn-primary" data-action="create-room" ${previewPoolCount === 0 ? "disabled" : ""}>创建房间</button>
        </div>
        </div>
      </section>

      <aside class="home-sidebar">
        <button class="library-note meals-note" data-action="open-modal" data-modal="meals">
          <strong>餐后评价</strong><span>${readVisits().filter((visit) => visit.rating).length} 条已评价 · 查看饭局记录</span>
        </button>
        <section class="panel join-note">
          <h2 class="panel-title">加入饭局</h2>
          <label for="join-code-input">房间号</label>
          <input id="join-code-input" class="input-box" type="text" autocapitalize="none" spellcheck="false"
                 inputmode="${sync.isCloudMode() ? "text" : "numeric"}" maxlength="${sync.isCloudMode() ? 16 : 4}" placeholder="粘贴房间号" />
          <button class="btn btn-secondary" data-action="join-room">进入房间</button>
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
    if (state.shortlist) return renderShortlist(r);
    if (r.status === "lobby") return renderLobbyView(r);
    if (r.status === "voting") return renderVotingView(r);
    if (r.status === "screening" || r.status === "final_voting") return renderCatalogBallot(r);
    if (r.status === "revealed" && state.draw) return renderDraw(r);
    return renderRevealedView(r);
  }

  function renderLobbyView(r) {
    const members = Object.values(r.participants || {});
    const shareUrl = location.origin + location.pathname + "#room=" + r.room_code;
    const eligibleCount = filterEligibleRestaurants(r).length;
    const target = shortlistTarget(r);
    const full = r.filters?.mode === "full";

    return `
      <div class="panel">
        <div class="room-code-hero">
          <div class="eyebrow">饭局房间号</div>
          <div class="room-code-num ${sync.isCloudMode() ? "cloud-room-code" : ""}">${escapeHtml(r.room_code)}</div>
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
                ${m.dietary && m.dietary.length ? `<small style="color:var(--primary)">(${m.dietary.length}项忌口)</small>` : ""}
              </span>`
            )
            .join("")}
        </div>

        <p style="font-size:12.5px;color:var(--text-muted);margin:12px 0 16px;">
          ${eligibleCount} 家符合区域、预算和忌口。${full ? "每人过一遍，给餐厅标记保留或排除。"
            : eligibleCount < target ? `候选不足 ${target} 家，可返回首页放宽筛选。` : `房主确认 ${target} 家后，全员开始盲投。`}
        </p>

        ${r.host_id === state.profile.uid
          ? `<button class="btn btn-primary" data-action="${full ? "start-full-screening" : "start-shortlist"}"
                     ${eligibleCount < (full ? 1 : target) ? "disabled" : ""}>
               ${full ? `开始完整筛选 · ${eligibleCount} 家` : "筛选候选餐厅"}
             </button>`
          : `<p class="panel-sub">${full ? "等待房主开始完整筛选" : "等待房主确认候选餐厅"}</p>`}

        ${
          !sync.isCloudMode()
            ? `<button class="btn btn-secondary" style="margin-top:10px;" data-action="sim-bot">
                 🧪 本地演示：模拟一位课友进房
               </button>`
            : ""
        }

        <button class="btn btn-secondary" style="margin-top:10px;" data-action="leave-room">退出房间</button>
      </div>
    `;
  }

  function renderShortlist(room) {
    const { target, kept, next, eligibleCount } = getShortlist(room);
    const draft = state.shortlist;
    const ready = kept.length === target;
    const restaurant = getRestaurantById(next);

    return `
      <section class="panel shortlist-window">
        <div class="window-bar">
          <h2>筛选候选餐厅</h2>
          <button class="window-close" data-action="cancel-shortlist" aria-label="退出筛选" ${draft.publishing ? "disabled" : ""}>×</button>
        </div>
        <div class="window-body">
          <div class="quick-header">
            <div class="shortlist-count" aria-live="polite"><strong>${kept.length}<span>/${target}</span></strong> 已确认</div>
            <span class="quick-policy">${room.filters?.recentPolicy === "random" ? "纯随机顺序"
              : draft.tasteCount ? `参考 ${draft.tasteCount} 人的口味` : "优先没看过的"} · ${eligibleCount} 家</span>
          </div>
          <ol class="kept-notes candidate-slots" aria-label="候选名额">${Array.from({length: target}, (_, index) =>
            `<li class="${kept[index] ? "" : "vacant"}"><span>${index + 1}</span>${escapeHtml(getRestaurantById(kept[index])?.nameZh || "待选")}</li>`).join("")}</ol>
          ${ready ? `
            <button class="btn btn-primary" data-action="publish-shortlist" ${draft.publishing ? "disabled" : ""}>
              ${draft.publishing ? "正在开启盲投…" : "开始盲投"}
            </button>
          ` : restaurant ? `
            <p class="gesture-hint"><span>← 左滑跳过</span><span>右滑加入 →</span></p>
            <div class="swipe-stage">
              <div class="swipe-card-wrapper ${draft.motion ? "card-enter " + draft.motion : ""}" data-gesture="shortlist" data-id="${escapeHtml(next)}">
                <div class="swipe-stamp pass" aria-hidden="true">跳过</div>
                <div class="swipe-stamp like" aria-hidden="true">加入候选</div>
                ${renderRestaurantCardInner(restaurant)}
              </div>
            </div>
            <div class="btn-row shortlist-actions">
              <button class="btn btn-secondary" data-action="skip-candidate" data-id="${escapeHtml(next)}">跳过，换一家 <kbd>←</kbd></button>
              <button class="btn btn-primary" data-action="keep-candidate" data-id="${escapeHtml(next)}">加入候选 <kbd>→</kbd></button>
            </div>
          ` : `
            <p class="shortlist-empty">${eligibleCount < target
              ? `目前只有 ${eligibleCount} 家符合条件。可返回房间更新忌口，或回首页放宽筛选。`
              : "这一批已看完。可以重新查看刚才跳过的餐厅。"}</p>
            ${eligibleCount >= target ? '<button class="btn btn-primary" data-action="review-skipped">重新查看跳过的餐厅</button>' : ""}
          `}
          ${draft.decisions.length ? `<button class="plain-action" data-action="undo-shortlist" ${draft.publishing ? "disabled" : ""}>撤回上一步</button>` : ""}
        </div>
      </section>
    `;
  }

  function ballotProgressContent(room) {
    const members = Object.values(room.participants);
    const ballots = room.votes || {};
    const title = room.status === "screening" ? "第一步 · 逐家筛选"
      : room.status === "final_voting" ? "第二步 · 最终一票" : `第 ${room.round} 轮盲投`;
    return `
      <div class="progress-heading">
        <h2>${title}</h2>
        <span role="status">已提交 ${Object.keys(ballots).length} / ${members.length} 人</span>
      </div>
      <div class="member-grid">
        ${members.map((member) => `<span class="member-pill ${ballots[member.uid] ? "done" : ""}">
          ${escapeHtml(member.avatar)} ${escapeHtml(member.name)} · ${ballots[member.uid] ? "已提交" : "待提交"}
        </span>`).join("")}
      </div>
    `;
  }

  function renderBallotProgress(room) {
    return `<section class="panel progress-panel" id="ballot-progress">${ballotProgressContent(room)}</section>`;
  }

  function renderVoteWaiting(room) {
    const screening = room.status === "screening";
    return `
      <section class="panel waiting-panel">
        <h3 class="panel-title">${screening ? "初筛已提交" : "投票已提交"}</h3>
        <p class="panel-sub">${screening ? "全员提交后，共同保留的餐厅会进入下一步。" : "全员投完后，这里会显示结果。"}</p>
        ${!sync.isCloudMode() ? '<button class="btn btn-primary" data-action="sim-bot">让模拟课友提交</button>' : ""}
        <div class="btn-row">
          <button class="btn btn-secondary" data-action="edit-my-votes">修改我的选择</button>
          ${room.host_id === state.profile.uid && !screening
            ? '<button class="btn btn-secondary" data-action="force-reveal">提前开奖</button>'
            : '<button class="btn btn-secondary" data-action="leave-room">退出房间</button>'}
        </div>
      </section>`;
  }

  function renderCatalogBallot(room) {
    const progress = renderBallotProgress(room);
    if (room.votes?.[state.profile.uid] && !state.editingVotesAfterSubmit) return progress + renderVoteWaiting(room);

    const final = room.status === "final_voting";
    return `${progress}
      <section class="panel catalog-window">
        <div class="window-bar"><h3>${final ? "选你最想去的一家" : `查看 ${room.candidate_ids.length} 家餐厅`}</h3></div>
        <div class="window-body">
          <p class="panel-sub">${final ? "这些餐厅都获全员保留。每人一票，票数并列时抽签。"
            : "给每家店标记保留或排除。最后一家标完会自动提交。"} </p>
          <div class="catalog-list">
            ${room.candidate_ids.map((id) => {
              const restaurant = getRestaurantById(id);
              const selected = final ? state.draftVotes.choice === id : state.draftVotes[id];
              const name = restaurant?.nameZh || restaurant?.name || "餐厅资料暂缺";
              const photo = restaurant?.signatureDishes?.find((dish) => dish.photo?.url)?.photo;
              return `<div class="catalog-row" data-rest-row="${escapeHtml(id)}" data-mark="${final && selected ? "choice" : selected || ""}">
                <div class="catalog-row-main">
                  ${photo ? `<img class="dish-img review-photo" src="${escapeHtml(photo.url)}" alt="" loading="lazy" draggable="false">` : ""}
                  <div class="catalog-label">
                    <h4>${escapeHtml(name)}</h4>
                    ${restaurant ? `<p>${escapeHtml(restaurant.area)} · ${compactPrice(restaurant)}</p>` : ""}
                  </div>
                  ${final
                    ? `<button class="list-vote-btn final-choice" data-action="final-choice" data-id="${escapeHtml(id)}"
                        aria-pressed="${Boolean(selected)}" aria-label="选 ${escapeHtml(name)}">选这家</button>`
                    : `<div class="catalog-choices" role="group" aria-label="${escapeHtml(name)}">
                        <button class="list-vote-btn" data-action="list-vote" data-id="${escapeHtml(id)}" data-choice="pass"
                          aria-pressed="${selected === "pass"}">排除</button>
                        <button class="list-vote-btn" data-action="list-vote" data-id="${escapeHtml(id)}" data-choice="like"
                          aria-pressed="${selected === "like"}">保留</button>
                      </div>`}
                </div>
                ${restaurant ? `<details class="catalog-details" data-details-id="${escapeHtml(id)}"><summary>餐厅详情</summary><div></div></details>` : ""}
              </div>`;
            }).join("")}
          </div>
        </div>
        <div class="ballot-dock">
          <div><span data-ballot-count aria-live="polite">${ballotCountText(room)}</span>
          ${!final ? `<progress data-ballot-progress value="${countMarked(room)}" max="${room.candidate_ids.length}" aria-label="餐厅标记进度"></progress>` : ""}</div>
          ${!final ? '<button class="plain-action" data-action="next-unmarked">跳到下一家未标记</button>' : ""}
          <button class="btn btn-primary" data-action="submit-votes" ${final ? "" : "data-auto-submit"} ${canSubmitBallot(room) ? "" : "disabled"}>${ballotButtonText(room)}</button>
        </div>
      </section>`;
  }

  function countMarked(room) {
    return room.candidate_ids.filter((id) => state.draftVotes[id]).length;
  }

  function canSubmitBallot(room) {
    return !state.savingBallot && (room.status === "final_voting"
      ? room.candidate_ids.includes(state.draftVotes.choice)
      : countMarked(room) === room.candidate_ids.length);
  }

  function ballotCountText(room) {
    return room.status === "final_voting"
      ? (state.draftVotes.choice ? "已选 1 家" : "请选择 1 家")
      : `已标记 ${countMarked(room)} / ${room.candidate_ids.length} 家`;
  }

  function ballotButtonText(room) {
    if (state.savingBallot) return "正在提交…";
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

  function markBallot(id, choice) {
    const room = state.room;
    if (!room?.candidate_ids.includes(id) || state.savingBallot) return;
    const final = room.status === "final_voting";
    if (final) state.draftVotes.choice = id;
    else state.draftVotes[id] = choice;
    saveBallotDraft();

    document.querySelectorAll("[data-rest-row]").forEach((row) => {
      const rowId = row.dataset.restRow;
      if (!final && rowId !== id) return;
      const selection = final ? (rowId === id ? "choice" : "") : choice;
      row.dataset.mark = selection;
      row.querySelectorAll(".list-vote-btn").forEach((button) => {
        const selected = final ? rowId === id : button.dataset.choice === choice;
        button.setAttribute("aria-pressed", String(selected));
        button.classList.toggle("selected-like", selected && choice === "like");
        button.classList.toggle("selected-pass", selected && choice === "pass");
      });
      const card = row.querySelector(".rest-card");
      card?.classList.toggle("vote-like", selection === "like");
      card?.classList.toggle("vote-pass", selection === "pass");
    });
    updateBallotControls();
    if (!final && !state.editingVotesAfterSubmit && canSubmitBallot(room)) void submitMyVotes();
  }

  function renderVotingView(r) {
    const cids = r.candidate_ids || [];
    const progressHeader = renderBallotProgress(r);
    if (r.votes?.[state.profile.uid] && !state.editingVotesAfterSubmit) return progressHeader + renderVoteWaiting(r);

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
      const listCards = cids
        .map((cid) => {
          const rest = getRestaurantById(cid);
          const v = state.draftVotes[cid];
          const footer = `
            <div class="list-vote-bar">
              <button type="button" class="list-vote-btn ${v === "pass" ? "selected-pass" : ""}"
                      data-action="list-vote" data-id="${cid}" data-choice="pass" aria-pressed="${v === "pass"}">排除</button>
              <button type="button" class="list-vote-btn ${v === "like" ? "selected-like" : ""}"
                      data-action="list-vote" data-id="${cid}" data-choice="like" aria-pressed="${v === "like"}">保留</button>
            </div>`;
          return `<div class="comparison-card" data-rest-row="${cid}">${renderRestaurantCardInner(rest, footer)}</div>`;
        })
        .join("");

      return `
        ${progressHeader}
        ${toolbar}
        ${listCards}
        <div class="ballot-dock"><span data-ballot-count>${ballotCountText(r)}</span>
          <button class="btn btn-primary" data-action="submit-votes" data-auto-submit ${canSubmitBallot(r) ? "" : "hidden disabled"}>${ballotButtonText(r)}</button>
        </div>
      `;
    }

    if (state.swipeIndex >= cids.length) {
      return `
        ${progressHeader}
        ${toolbar}
        <div class="panel ballot-queue">
          <h3 class="panel-title">已标完 ${cids.length} 家</h3>
          <button class="btn btn-primary" data-action="submit-votes" ${canSubmitBallot(r) ? "" : "disabled"}>${ballotButtonText(r)}</button>
        </div>
      `;
    }

    const currentRest = getRestaurantById(cids[state.swipeIndex]);
    return `
      ${progressHeader}
      ${toolbar}
      <p class="gesture-hint"><span>← 左滑跳过</span><span>右滑保留 →</span></p>
      <div class="swipe-stage">
        <div data-gesture="vote" class="swipe-card-wrapper ${state.swipeMotion ? "card-enter " + state.swipeMotion : ""}">
          <div class="swipe-stamp like" aria-hidden="true">保留</div>
          <div class="swipe-stamp pass" aria-hidden="true">跳过</div>
          ${renderRestaurantCardInner(currentRest)}
        </div>
      </div>
      <div class="swipe-controls">
        <button type="button" class="act-btn pass" data-action="swipe-choice" data-choice="pass">跳过 <kbd>←</kbd></button>
        <button type="button" class="act-btn undo" data-action="swipe-undo" ${state.swipeHistory.length === 0 ? "disabled" : ""}>撤回</button>
        <button type="button" class="act-btn like" data-action="swipe-choice" data-choice="like">保留 <kbd>→</kbd></button>
      </div>
    `;
  }

  function prepareDraw(room) {
    cancelDraw();
    const pool = room?.result?.survivorIds;
    const draw = room?.result?.draw;
    if (!draw || draw.size < 2 || pool?.length !== draw.size || pool[draw.slot - 1] !== room.result.winnerId) return;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const times = Array.from({ length: 25 }, (_, step) => (step + 1) * 60).concat(1680, 2000, 2500);
    const selected = draw.slot - 1;
    state.draw = {
      pool,
      selected,
      initial: (selected + pool.length - times.length % pool.length) % pool.length,
      index: reduced ? selected : (selected + pool.length - times.length % pool.length) % pool.length,
      times,
      reduced,
      settled: reduced,
      started: performance.now(),
    };
  }

  function cancelDraw() {
    if (state.drawFrame) cancelAnimationFrame(state.drawFrame);
    state.drawFrame = 0;
    state.draw = null;
  }

  function drawName(id) {
    const restaurant = getRestaurantById(id);
    return restaurant?.nameZh || restaurant?.name || "餐厅资料暂缺";
  }

  function drawNumber(index) {
    return String(index + 1).padStart(2, "0");
  }

  function drawOptions(pool, current) {
    return pool.map((id, index) => `<li data-draw-option="${index}" class="${index === current ? "current" : ""}">
      <span>${drawNumber(index)}</span><strong>${escapeHtml(drawName(id))}</strong>
    </li>`).join("");
  }

  function renderDraw(room) {
    const { pool, index, reduced, settled } = state.draw;
    const tied = room.result.mode === "favorite_tie";
    const list = `<ol class="draw-options" aria-label="抽签候选">${drawOptions(pool, index)}</ol>`;
    return `<section class="panel draw-window" aria-labelledby="draw-title">
      <div class="window-bar"><h2 id="draw-title">饭局抽签</h2><span class="draw-set-size">${pool.length} 家入签</span></div>
      <div class="window-body draw-body">
        <p class="panel-sub">${tied ? "这几家终选票数并列。" : "这几家都获全员保留。"}每家抽中机会相同。</p>
        <div class="draw-stage ${settled ? "is-settled" : ""}">
          <div class="draw-ticket" aria-hidden="true">
            <span class="draw-ticket-index"><small>NO.</small><b data-draw-index>${drawNumber(index)}</b></span>
            <div class="draw-ticket-copy"><small data-draw-label>${settled ? "抽中" : "抽签中"}</small>
              <strong data-draw-name>${escapeHtml(drawName(pool[index]))}</strong></div>
            <svg class="draw-barcode" viewBox="0 0 49 48" aria-hidden="true" fill="currentColor" shape-rendering="crispEdges">
              <path d="M0 2h3v44H0z M5 2h1v44H5z M8 2h4v44H8z M14 2h2v44h-2z M18 2h1v44h-1z M21 2h5v44h-5z M28 2h1v44h-1z M31 2h3v44h-3z M36 2h2v44h-2z M40 2h4v44h-4z M46 2h3v44h-3z"/>
            </svg>
          </div>
          <div class="draw-confetti" aria-hidden="true">${Array.from({ length: 10 }, () => "<i></i>").join("")}</div>
        </div>
        ${pool.length <= 5 ? list : `<details class="draw-all"><summary>查看全部 ${pool.length} 家候选</summary>${list}</details>`}
        <div class="draw-footer">
          <div class="draw-meter" data-draw-progress role="progressbar" aria-label="开奖进度"
            aria-valuemin="0" aria-valuemax="100" aria-valuenow="${settled ? 100 : 0}"><span></span></div>
          <button class="btn btn-secondary" data-action="show-draw-result">${reduced ? "查看结果" : "直接看结果"}</button>
        </div>
      </div>
    </section>`;
  }

  function animateDraw() {
    const draw = state.draw;
    if (draw.reduced || state.drawFrame) return;
    let lastStep = -1;
    let roll;
    let lastPercent = -1;
    function frame(now) {
      if (state.draw !== draw) return;
      const elapsed = now - draw.started;
      const duration = draw.times.at(-1);
      const settled = elapsed >= duration;
      const step = settled ? draw.times.length : draw.times.findIndex((time) => time > elapsed);
      const index = (draw.initial + step) % draw.pool.length;
      const stage = document.querySelector(".draw-stage");
      if (step !== lastStep && stage) {
        lastStep = step;
        document.querySelector(".draw-options .current")?.classList.remove("current");
        document.querySelector(`[data-draw-option="${index}"]`)?.classList.add("current");
        stage.querySelector("[data-draw-index]").textContent = drawNumber(index);
        stage.querySelector("[data-draw-name]").textContent = drawName(draw.pool[index]);
        draw.index = index;
        roll?.cancel();
        if (!settled && step > 0) {
          roll = stage.querySelector(".draw-ticket").animate([
            { transform: `rotateX(${step < 25 ? -8 : -20}deg) translateY(5px)` },
            { transform: "rotateX(0) translateY(0)" }
          ], { duration: step < 25 ? 58 : 190, easing: "cubic-bezier(.18,.75,.25,1)" });
        }
      }
      if (settled && !draw.settled) {
        draw.settled = true;
        stage?.classList.add("is-settled");
        if (stage) stage.querySelector("[data-draw-label]").textContent = "抽中";
      }
      const percent = Math.max(0, Math.min(100, Math.floor(100 * elapsed / duration)));
      if (percent !== lastPercent) {
        const meter = document.querySelector("[data-draw-progress]");
        meter?.setAttribute("aria-valuenow", String(percent));
        meter?.style.setProperty("--draw-progress", percent + "%");
        lastPercent = percent;
      }
      if (elapsed >= duration + 880) finishDraw();
      else state.drawFrame = requestAnimationFrame(frame);
    }
    state.drawFrame = requestAnimationFrame(frame);
  }

  function finishDraw() {
    if (!state.draw) return;
    const isFocused = document.activeElement?.dataset.action === "show-draw-result";
    cancelDraw();
    state.resultMotion = true;
    render();
    if (isFocused) document.querySelector(".result-note h2")?.focus({ preventScroll: true });
  }

  function renderDrawRecord(result) {
    const { ticket, slot, size } = result.draw;
    return `<details class="panel draw-record">
      <summary>抽签记录 · ${size} 家候选 · 抽中第 ${slot} 家</summary>
      <p>随机数 <strong>${ticket}</strong> 除以 ${size} 取余数，加 1 得到编号 <strong>${slot}</strong>。</p>
      <ol class="draw-options">${drawOptions(result.survivorIds, slot - 1)}</ol>
      <button class="plain-action" data-action="replay-draw">重播这次抽签</button>
    </details>`;
  }

  function renderRevealedView(r) {
    const res = r.result || computeRoomResult(r);
    const canDeal = r.host_id === state.profile.uid;
    const full = r.filters?.mode === "full";
    const newRound = full ? "start-full-screening" : "next-batch";

    if (res.mode === "no_intersection") {
      const compRest = getRestaurantById(res.compromiseId);
      return `
        <div class="panel">
          <h2 class="panel-title">这轮没有共同保留的餐厅</h2>
          <p class="panel-sub">${full ? "这一轮没有进入终选的餐厅。你们可以重新筛一轮，或回首页调整条件再建房。"
            : "可以换一批餐厅，或一起讨论被排除票最少的一家。"}</p>
          ${canDeal ? `<button class="btn btn-primary" style="margin-bottom:14px;" data-action="${newRound}">
            ${full ? "重新开启初筛" : "筛选下一批候选"}
          </button>` : ""}
          ${compRest && !full ? `<p class="panel-sub">排除票最少的餐厅</p>${renderRestaurantCardInner(compRest)}` : ""}
          <button class="btn btn-secondary" style="margin-top:12px;" data-action="leave-room">结束饭局返回首页</button>
        </div>
      `;
    }

    const winnerRest = getRestaurantById(res.winnerId);
    const otherSurvivors = (res.survivorIds || [])
      .filter((id) => id !== res.winnerId)
      .map((id) => getRestaurantById(id))
      .filter(Boolean);
    const method = {
      unanimous_single: "唯一全员保留",
      unanimous_random: "从共同保留的餐厅抽签",
      favorite: "最终投票得票最高",
      favorite_tie: "最高票并列，已抽签"
    }[res.mode] || "饭局结果";

    return `
      <section class="result-note ${state.resultMotion ? "result-arrival" : ""}">
        <span>今晚拍板 · ${method}</span>
        <h2 tabindex="-1">${escapeHtml(winnerRest?.nameZh || winnerRest?.name || "餐厅资料暂缺")}</h2>
        ${winnerRest ? `<button class="btn meal-result-btn" data-action="open-meal-review"
          data-id="${escapeHtml(winnerRest.id)}" data-key="${escapeHtml(currentRoomVisit(r).key)}">
          ${currentRoomVisit(r).rating ? "查看我的餐后评价" : "吃过了 · 写餐后评价"}</button>` : ""}
      </section>

      ${res.draw ? renderDrawRecord(res) : ""}

      ${renderRestaurantCardInner(winnerRest)}

      ${
        otherSurvivors.length > 0
          ? `<div class="panel" style="margin-top:14px;">
               <div class="eyebrow">${res.mode === "favorite_tie" ? "同票备选" : "同样获全员保留"}</div>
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

      <div class="btn-row" style="margin-top:14px;">
        ${canDeal ? `<button class="btn btn-secondary" data-action="${newRound}">${full ? "重新开启初筛" : "换一批候选"}</button>` : ""}
        <button class="btn btn-secondary" data-action="leave-room">返回首页</button>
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
      const restaurant = state.restaurants.find((item) => item.id === visit.id);
      return renderSheet("餐后评价", `
        <p class="meal-title">${escapeHtml(restaurant?.nameZh || restaurant?.name || "这次饭局")}</p>
        <form class="meal-form" id="meal-review-form">
          <label for="meal-rating">这顿饭打几分？</label>
          <select name="rating" id="meal-rating" class="input-box" required>
            <option value="">请选择 1–5 分</option>
            ${["还想再来", "挺满意", "还可以", "一般", "不想再来"].map((label, index) => {
              const rating = 5 - index;
              return `<option value="${rating}" ${rating === visit.rating ? "selected" : ""}>${rating} 分 · ${label}</option>`;
            }).join("")}
          </select>
          <label for="meal-dish">点过的菜 <small>选填</small></label>
          <input class="input-box" name="dish" id="meal-dish" maxlength="100" value="${escapeHtml(visit.dish)}" placeholder="下次还想点什么？">
          <label for="meal-note">我的评价 <small>选填</small></label>
          <textarea class="input-box" name="note" id="meal-note" maxlength="400" rows="3" placeholder="味道、分量或服务">${escapeHtml(visit.note)}</textarea>
          <p class="panel-sub">评价保存在当前浏览器。评分会用于「按口味推荐」。</p>
          <button class="btn btn-primary" type="submit">保存评价</button>
        </form>`, "cancel-meal-review");
    }

    if (state.activeModal === "meals") {
      const dateFormat = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeZone: "Europe/London" });
      const items = readVisits().map((visit) => {
        const restaurant = state.restaurants.find((item) => item.id === visit.id);
        if (!restaurant) return "";
        return `<li class="meal-entry">
          <div><time datetime="${escapeHtml(visit.date)}">${dateFormat.format(new Date(visit.date))}</time><strong>${escapeHtml(restaurant.nameZh || restaurant.name)}</strong></div>
          ${visit.rating ? `<p><b>${visit.rating} / 5</b> ${visit.dish ? `· ${escapeHtml(visit.dish)}` : ""}</p>` : ""}
          ${visit.note ? `<p class="meal-entry-note">${escapeHtml(visit.note)}</p>` : ""}
          <button class="btn btn-secondary" data-action="open-meal-review" data-id="${escapeHtml(visit.id)}"
            data-key="${escapeHtml(visit.key)}">${visit.rating ? "编辑评价" : "吃过了 · 写评价"}</button>
        </li>`;
      }).join("");
      return renderSheet("餐后评价", items ? `<ul class="meal-history">${items}</ul>`
        : '<p class="panel-sub">饭局开奖后会出现在这里。也可以从餐厅库给吃过的店写评价。</p>');
    }

    if (state.activeModal === "restaurant-detail") {
      const restaurant = state.restaurants.find((item) => item.id === state.detailId);
      if (!restaurant) return "";
      const review = readVisits().find((visit) => visit.id === restaurant.id && visit.rating);
      return renderSheet("餐厅菜品", `
        ${renderRestaurantCardInner(restaurant)}
        <div class="library-review">
          ${review ? `<p>我的评分 <strong>${review.rating} / 5</strong></p>
            ${review.dish ? `<p>点过 ${escapeHtml(review.dish)}</p>` : ""}
            ${review.note ? `<p>${escapeHtml(review.note)}</p>` : ""}` : ""}
          <div class="btn-row">
            <button class="btn btn-primary" data-action="open-meal-review" data-id="${escapeHtml(restaurant.id)}"
              data-key="${escapeHtml(review?.key)}">${review ? "编辑我的评价" : "吃过了 · 写餐后评价"}</button>
            ${review ? `<button class="btn btn-secondary" data-action="open-meal-review" data-id="${escapeHtml(restaurant.id)}">添加另一次用餐</button>` : ""}
          </div>
        </div>`, "back-to-library");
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
                (av) => `<button type="button" class="chip ${state.profile.avatar === av ? "active" : ""}" data-action="pick-avatar" data-avatar="${av}">${av}</button>`
              ).join("")}
            </div>
            <input id="prof-name-input" class="input-box" value="${escapeHtml(state.profileNameDraft)}" maxlength="16" placeholder="输入你的昵称" />

            <div class="section-label">我的长期硬性忌口（发牌自动避雷）</div>
            <div class="chip-group" style="margin-bottom:18px;">
              ${DIETARY_OPTIONS.map(
                (d) => `
                <button type="button" class="chip ${state.profile.dietary.includes(d.id) ? "active" : ""}"
                        data-action="toggle-my-diet" data-id="${d.id}">${d.label}</button>`
              ).join("")}
            </div>

            <label class="share-taste"><input id="share-taste" type="checkbox" ${state.profileShareTasteDraft ? "checked" : ""}>
              <span>参加饭局时分享口味倾向<small>房间可用菜系和风味分数做推荐。餐后评价原文留在当前浏览器。</small></span></label>
            <button class="btn btn-primary" data-action="save-profile">保存设置</button>
            </div>
          </div>
        </div>
      `;
    }

    if (state.activeModal === "db") {
      return `
        <div class="modal-backdrop" data-action="backdrop-close">
          <div class="modal-sheet" role="dialog" aria-modal="true" aria-labelledby="library-title">
            <div class="window-bar"><h3 id="library-title">餐厅库 · ${state.restaurants.length} 家</h3><button class="window-close" data-action="close-modal" aria-label="关闭餐厅库">×</button></div>
            <div class="window-body">
            <p class="panel-sub">新增或修改后立即在本机生效；点击「导出 JSON」替换静态站里的 <code>data/restaurants.json</code> 即可全员永久同步。</p>

            <div class="btn-row" style="margin-bottom:14px;">
              <button class="btn btn-primary" data-action="export-json">📥 导出 restaurants.json</button>
              <button class="btn btn-secondary" data-action="reset-custom-db">恢复默认库</button>
            </div>

            <details style="margin-bottom:14px;border:1px solid var(--border);border-radius:12px;padding:10px 12px;">
              <summary style="font-weight:800;cursor:pointer;">➕ 快速添加一家新餐厅</summary>
              <div style="display:flex;flex-direction:column;gap:8px;margin-top:10px;">
                <input id="new-r-zh" class="input-box" placeholder="中文店名（如：三叔烧腊）" />
                <input id="new-r-en" class="input-box" placeholder="英文店名（如：Three Uncles）" />
                <select id="new-r-zone" class="input-box">
                  <option value="ucl_walk">UCL 周边步行圈</option>
                  <option value="chinatown_soho">Chinatown / Soho</option>
                  <option value="kings_cross">King's Cross</option>
                </select>
                <div class="btn-row">
                  <input id="new-r-menu" class="input-box" type="number" step="0.5" placeholder="菜单人均 £ (如 14)" />
                  <input id="new-r-sc" class="input-box" type="number" step="0.5" value="12.5" placeholder="服务费% (如 12.5)" />
                </div>
                <input id="new-r-dish" class="input-box" placeholder="招牌菜名 + 价格（如：脆皮烧肉饭 £12.5）" />
                <input id="new-r-dish-img" class="input-box" placeholder="与菜品对应的照片 URL（可留空）" />
                <input id="new-r-pros" class="input-box" placeholder="👍 红榜亮点一句话" />
                <input id="new-r-cons" class="input-box" placeholder="💣 黑榜避雷一句话" />
                <button class="btn btn-primary" data-action="add-new-rest">保存添加</button>
              </div>
            </details>

            <label class="library-search" for="library-search">搜索店名</label>
            <input class="input-box" id="library-search" type="search" placeholder="中文或英文店名">
            <div class="library-list">
              ${state.restaurants
                .map(
                  (item) => `
                  <div class="library-row" data-library-name="${escapeHtml(item.nameZh + " " + item.name)}">
                    <div>
                      <strong>${escapeHtml(item.nameZh)}</strong>
                      <span style="color:var(--text-muted);font-size:12px;"> · ${item.unavailable ? "已停用" : compactPrice(item)}</span>
                    </div>
                    <div class="library-ops">
                      <button class="icon-pill" data-action="restaurant-detail" data-id="${escapeHtml(item.id)}">菜品与评价</button>
                      <button class="plain-action" data-action="delete-rest" data-id="${item.id}">删除</button>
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

  function bindSwipeGesture() {
    const card = document.querySelector("[data-gesture]");
    if (!card || state.activeModal) return;
    const controls = new AbortController();
    const options = { signal: controls.signal };
    const left = card.querySelector(".swipe-stamp.pass");
    const right = card.querySelector(".swipe-stamp.like");
    const accept = (keep) => {
      if (card.dataset.gesture === "shortlist") reviewCandidate(card.dataset.id, keep);
      else applySwipeChoice(keep ? "like" : "pass");
    };
    let gesture;

    function reset() {
      const id = gesture?.id;
      gesture = null;
      card.classList.remove("dragging", "card-enter");
      card.style.removeProperty("--drag-offset");
      card.style.removeProperty("--drag-tilt");
      left.style.opacity = "";
      right.style.opacity = "";
      if (id != null && card.hasPointerCapture(id)) card.releasePointerCapture(id);
    }

    card.addEventListener("pointerdown", (event) => {
      if (!event.isPrimary || event.button !== 0 || gesture
        || event.target.closest("a, button, summary, input, textarea, select, .dishes-scroll")) return;
      gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, locked: false, offset: 0 };
    }, options);

    window.addEventListener("pointermove", (event) => {
      if (gesture?.id !== event.pointerId) return;
      const dx = event.clientX - gesture.x;
      const dy = event.clientY - gesture.y;
      if (!gesture.locked) {
        if (Math.abs(dy) > 9 && Math.abs(dy) > Math.abs(dx)) {
          reset();
          return;
        }
        if (Math.abs(dx) < 12 || Math.abs(dx) <= Math.abs(dy) * 1.3) return;
        gesture.locked = true;
        card.classList.remove("card-enter");
        card.classList.add("dragging");
        card.setPointerCapture(event.pointerId);
      }
      gesture.offset = dx;
      card.style.setProperty("--drag-offset", `${Math.max(-112, Math.min(112, dx * .64))}px`);
      card.style.setProperty("--drag-tilt", `${Math.max(-7, Math.min(7, dx / 18))}deg`);
      const strength = Math.min(1, Math.max(0, (Math.abs(dx) - 15) / 64));
      left.style.opacity = dx < 0 ? String(strength) : "0";
      right.style.opacity = dx > 0 ? String(strength) : "0";
    }, options);

    window.addEventListener("pointerup", (event) => {
      if (gesture?.id !== event.pointerId) return;
      const { locked, offset, x } = gesture;
      reset();
      const threshold = Math.max(58, Math.min(94, card.offsetWidth * 0.19));
      const displacement = Number.isFinite(event.clientX) ? event.clientX - x : offset;
      if (locked && Math.abs(displacement) >= threshold) accept(displacement > 0);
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
      if (state.activeModal || event.repeat || event.altKey || event.ctrlKey || event.metaKey
        || !["ArrowLeft", "ArrowRight"].includes(event.key)
        || event.target.closest?.("input, textarea, select, a, summary, [contenteditable], .dishes-scroll")) return;
      event.preventDefault();
      accept(event.key === "ArrowRight");
    }, options);

    state.cancelSwipe = () => {
      controls.abort();
      reset();
    };
  }

  function applySwipeChoice(choice) {
    if (state.room?.status !== "voting" || state.savingBallot) return;
    const currentId = state.room.candidate_ids[state.swipeIndex];
    if (!currentId) return;
    state.swipeHistory.push({ index: state.swipeIndex, id: currentId, previous: state.draftVotes[currentId] });
    state.draftVotes[currentId] = choice;
    state.swipeIndex = nextUnmarkedIndex(state.room);
    state.swipeMotion = choice;
    saveBallotDraft();
    const chosenButton = document.activeElement?.dataset.action === "swipe-choice";
    render();
    if (canSubmitBallot(state.room)) void submitMyVotes();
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

      if (action === "go-home") {
        if (state.room && !confirm("确定离开当前房间返回首页吗？")) return;
        await leaveRoom();
      } else if (action === "open-modal") {
        state.activeModal = btn.dataset.modal;
        if (state.activeModal === "profile") {
          state.profileNameDraft = state.profile.name;
          state.profileShareTasteDraft = Boolean(state.profile.shareTaste);
        }
        render();
        document.querySelector(".window-close")?.focus({ preventScroll: true });
      } else if (action === "open-meal-review") {
        openMealReview(btn.dataset.id, btn.dataset.key);
      } else if (action === "restaurant-detail") {
        state.detailId = btn.dataset.id;
        state.activeModal = "restaurant-detail";
        render();
        document.querySelector(".window-close")?.focus({ preventScroll: true });
      } else if (action === "back-to-library" || action === "cancel-meal-review") {
        state.activeModal = action === "back-to-library" ? "db" : state.reviewReturn;
        state.reviewDraft = null;
        render();
      } else if (action === "close-modal" || action === "backdrop-close") {
        if (action === "backdrop-close" && e.target !== btn) return;
        state.activeModal = null;
        render();
      } else if (action === "set-room-mode") {
        state.createForm.mode = btn.dataset.mode;
        render();
      } else if (action === "all-zones") {
        state.createForm.zones = ZONE_OPTIONS.map(({ id }) => id);
        render();
      } else if (action === "set-recent-policy") {
        state.createForm.recentPolicy = btn.dataset.value;
        render();
      } else if (action === "toggle-zone") {
        const zId = btn.dataset.id;
        const arr = state.createForm.zones;
        if (arr.includes(zId)) {
          if (arr.length > 1) state.createForm.zones = arr.filter((x) => x !== zId);
          else showToast("至少保留一个觅食区域哦");
        } else {
          state.createForm.zones = [...arr, zId];
        }
        render();
      } else if (action === "set-budget") {
        state.createForm.maxBudget = Number(btn.dataset.val);
        render();
      } else if (action === "set-deal-count") {
        state.createForm.dealCount = Number(btn.dataset.val);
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
      } else if (action === "start-shortlist" || action === "next-batch") {
        startShortlist();
      } else if (action === "show-draw-result") {
        finishDraw();
      } else if (action === "replay-draw") {
        prepareDraw(state.room);
        render();
        window.scrollTo(0, 0);
      } else if (action === "keep-candidate" || action === "skip-candidate") {
        reviewCandidate(btn.dataset.id, action === "keep-candidate");
      } else if (action === "review-skipped") {
        state.shortlist.decisions = state.shortlist.decisions.filter(({ keep }) => keep);
        render();
      } else if (action === "undo-shortlist") {
        state.shortlist.decisions.pop();
        render();
      } else if (action === "cancel-shortlist") {
        state.shortlist = null;
        render();
      } else if (action === "publish-shortlist") {
        await publishShortlist();
      } else if (action === "leave-room") {
        await leaveRoom();
      } else if (action === "sim-bot") {
        await simulateClassmateAction();
      } else if (action === "set-view-mode") {
        state.voteViewMode = btn.dataset.mode;
        if (state.voteViewMode === "swipe") state.swipeIndex = nextUnmarkedIndex(state.room);
        render();
      } else if (action === "swipe-choice") {
        applySwipeChoice(btn.dataset.choice);
      } else if (action === "swipe-undo") {
        const last = state.swipeHistory.pop();
        if (last) {
          if (last.previous) state.draftVotes[last.id] = last.previous;
          else delete state.draftVotes[last.id];
          state.swipeIndex = last.index;
          saveBallotDraft();
          render();
        }
      } else if (action === "list-vote") {
        markBallot(btn.dataset.id, btn.dataset.choice);
      } else if (action === "final-choice") {
        markBallot(btn.dataset.id, "choice");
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
      } else if (action === "edit-my-votes") {
        state.editingVotesAfterSubmit = true;
        if (state.room.status === "voting") state.voteViewMode = "list";
        state.swipeIndex = nextUnmarkedIndex(state.room);
        saveBallotDraft();
        render();
      } else if (action === "force-reveal") {
        await forceRevealNow();
      } else if (action === "pick-avatar") {
        state.profile.avatar = btn.dataset.avatar;
        render();
      } else if (action === "toggle-my-diet") {
        const did = btn.dataset.id;
        const list = state.profile.dietary;
        state.profile.dietary = list.includes(did) ? list.filter((x) => x !== did) : [...list, did];
        render();
      } else if (action === "save-profile") {
        const nameInp = document.getElementById("prof-name-input");
        const newName = (nameInp ? nameInp.value.trim() : "") || state.profile.name;
        saveProfile({ name: newName, shareTaste: state.profileShareTasteDraft });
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
        const menuAvg = Number(document.getElementById("new-r-menu")?.value || 15);
        const sc = Number(document.getElementById("new-r-sc")?.value || 12.5);
        const dineInTotal = Number((menuAvg * (1 + sc / 100)).toFixed(1));
        const dishRaw = document.getElementById("new-r-dish")?.value.trim() || "店内招牌必点 £14.0";
        const dishImg = document.getElementById("new-r-dish-img")?.value.trim();
        const pros = document.getElementById("new-r-pros")?.value.trim() || "同学手动添加推荐好店";
        const cons = document.getElementById("new-r-cons")?.value.trim() || "暂无明显槽点";

        const newItem = {
          id: "custom_" + Date.now(),
          name: nameEn,
          nameZh,
          zone,
          area: zone === "ucl_walk" ? "UCL 周边" : zone === "chinatown_soho" ? "Chinatown/Soho" : "King's Cross",
          transportText: "手动添加店铺",
          cuisine: "chinese_stirfry",
          cuisineLabel: "自定义餐厅",
          menuAvg,
          serviceChargePct: sc,
          serviceChargeNote: sc > 0 ? `堂食 +${sc}%` : "免服务费",
          dineInTotal,
          rating: 4.5,
          googleRating: 4.5,
          seatGroup5to6: "easy",
          cashOnly: false,
          queueLevel: "low",
          moodTags: [],
          dietary: {
            hasNonSpicy: true,
            hasSeafoodFree: true,
            hasBeefFree: true,
            halalOrPorkFree: true,
            vegetarianFriendly: true
          },
          signatureDishes: [{ name: dishRaw, ...(dishImg && { photo: { url: dishImg } }) }],
          pros,
          cons,
          summary: `${nameZh}（手填菜单参考价 £${menuAvg}，未核验）`,
          links: {
            googleMaps: "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(nameEn + " London"),
            xiaohongshu: "https://www.xiaohongshu.com/search_result?keyword=" + encodeURIComponent("伦敦 " + nameZh),
            baimi: "https://www.google.com/search?q=" + encodeURIComponent(nameEn + " London 点评")
          }
        };
        state.restaurants.unshift(newItem);
        localStorage.setItem(CUSTOM_RESTS_KEY, JSON.stringify(state.restaurants));
        showToast("已添加新餐厅！");
        render();
      } else if (action === "delete-rest") {
        const targetId = btn.dataset.id;
        state.restaurants = state.restaurants.filter((x) => x.id !== targetId);
        localStorage.setItem(CUSTOM_RESTS_KEY, JSON.stringify(state.restaurants));
        render();
      } else if (action === "reset-custom-db") {
        localStorage.removeItem(CUSTOM_RESTS_KEY);
        await loadRestaurants();
        showToast("已恢复预置 38 家餐厅库");
        render();
      } else if (action === "export-json") {
        const blob = new Blob([JSON.stringify(state.restaurants, null, 2)], { type: "application/json" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = "restaurants.json";
        a.click();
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
      if (!content.childElementCount) content.innerHTML = renderRestaurantCardInner(getRestaurantById(details.dataset.detailsId));
    }, true);
    app.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && event.target.id === "join-code-input") void onJoinRoomByCode(event.target.value);
      if (event.key === "Escape" && state.activeModal) {
        state.activeModal = state.activeModal === "meal-review" ? state.reviewReturn
          : state.activeModal === "restaurant-detail" ? "db" : null;
        render();
      }
    });
    app.addEventListener("input", (event) => {
      const field = event.target;
      if (field.id === "prof-name-input") state.profileNameDraft = field.value;
      if (field.id === "share-taste") state.profileShareTasteDraft = field.checked;
      if (field.id === "library-search") {
        const query = field.value.toLowerCase().trim();
        app.querySelectorAll("[data-library-name]").forEach((row) => {
          row.hidden = !row.dataset.libraryName.toLowerCase().includes(query);
        });
      }
      if (field.form?.id === "meal-review-form" && state.reviewDraft) {
        state.reviewDraft = { ...state.reviewDraft, [field.name]: field.name === "rating" ? Number(field.value) : field.value };
      }
    });
    app.addEventListener("submit", (event) => {
      if (event.target.id !== "meal-review-form") return;
      event.preventDefault();
      void saveMealReview();
    });
    let scrollFrame = 0;
    const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
    window.addEventListener("scroll", () => {
      if (reducedMotion.matches || scrollFrame) return;
      scrollFrame = requestAnimationFrame(() => {
        scrollFrame = 0;
        document.body.style.setProperty("--grid-offset", `${Math.round(window.scrollY * .7) % 26}px`);
      });
    }, { passive: true });
    await loadRestaurants();
    render();
    const match = location.hash.match(/room=([A-Za-z0-9_-]+)/);
    if (match && match[1]) {
      await onJoinRoomByCode(match[1]);
    }
  }

  bootstrap();
})();
