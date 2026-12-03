// 新手引导：默认关闭。首页点「新手引导」后开启跟随模式，之后每个页面第一次进入时，
// 签箱吉祥物用聚光灯一步步讲解；中途点「跳过」会关掉跟随模式。右上角「?」随时重看当前页面。
(function () {
  const STORE_KEY = "ucl_eat_guide_seen_v1";
  const ON_KEY = "ucl_eat_guide_on_v1";
  const START_DELAY = 650; // 等换页动画落定再开始

  // 每个页面的引导步骤。sel 找不到时这一步自动跳过；没有 sel 的步骤居中显示。
  // up：从匹配到的元素往上取几层父元素作为高亮区域。
  const TOURS = {
    home: [
      { face: "happy", title: "嗨，我是签箱！", text: "不知道吃啥的时候，大家把想吃的店投进我肚子里，再一起开箱抽签。花 30 秒带你认识一下？" },
      { sel: '[data-action="set-room-mode"]', up: 1, face: "wink", title: "先选模式",
        text: "「快速盲投」：每人先往公共箱放几家，再一起筛一轮。「完整筛选」：大家把整个餐厅库过一遍。第一次用选快速盲投就好。" },
      { sel: '[data-action="toggle-zone"]', up: 1, face: "wow", title: "去哪儿吃",
        text: "勾上想去的区域。下面还能设预算和忌口，不合适的店不会出现在候选里。" },
      { sel: '[data-action="create-room"]', face: "determined", title: "建房开局",
        text: "点这里建房，会拿到 4 位邀请码，发到群里叫上饭搭子。一个人也能用。" },
      { sel: "#join-code-input", up: 1, face: "happy", title: "朋友已经开好房了？",
        text: "把朋友发来的 4 位邀请码填在这里，直接加入他的房间。" }
    ],
    lobby: [
      { sel: '[data-action="copy-share-link"]', up: 1, face: "wink", title: "把邀请码发出去",
        text: "复制链接或者直接报 4 位数字。朋友进房后，头像会出现在下面的名单里。" },
      { sel: '[data-action="start-picking"], [data-action="start-full-screening"], [data-action="start-shortlist"]', face: "determined", title: "人齐了就开始",
        text: "只有房主能点开始。中途有人加入也没关系，他会接着这一轮一起选。" }
    ],
    pick: [
      { sel: '[data-action="keep-candidate"]', up: 1, face: "wink", title: "一次看一家",
        text: "上面是一家店的卡片。想吃就右滑或点「放进签箱」；左滑或点「否决」= 这家不要，只要有一个人否决，它就进不了这一局的公共箱。选够数量会自动提交。" },
      { sel: "#ballot-progress", face: "happy", title: "公共签箱",
        text: "有人想吃且没人否决的店会进公共箱。交齐前，别人只看得到你放了几家。否决只管这一局，新开一局可以重新选。" }
    ],
    vote: [
      { sel: '[data-action="swipe-choice"], [data-action="list-vote"]', up: 1, face: "wink", title: "逐家表态",
        text: "每家店都标一次。选「想吃」把它放进公共箱，也可以点「随便」；点「否决」= 一票否决，这家进不了公共箱。标完会自动提交。" },
      { sel: "#ballot-progress", face: "happy", title: "盲投进行中",
        text: "大家的选择互相看不到。多人都交齐后，会一起筛公共箱。" }
    ],
    round2: [
      { sel: '[data-action="swipe-choice"], [data-action="list-vote"]', up: 1, face: "wow", title: "第二轮：一起筛公共箱",
        text: "上面是大家第一轮放进来的店，重复的只算一家。想去就点「保留」或右滑；「否决」或左滑 = 一票否决，这家直接出局。" },
      { sel: "#ballot-progress", face: "star", title: "保留越多，签越多",
        text: "没被否决的店，每有一个人保留就多一张签。开箱时按签抽，大家都想去的店更容易被抽中。" }
    ],
    waiting: [
      { sel: '[data-action="force-advance"]', face: "nervous", title: "在等别人",
        text: "你已经交了。等其他人选完会自动开箱；有人挂机的话，房主可以在这里直接开箱。" }
    ],
    draw: [
      { sel: "#draw-title", up: 1, passive: true, face: "star", title: "开箱啦",
        text: "大家一起等滚轴停下。抽中后点贴纸给大家一个反应。" }
    ]
  };

  let seen = {};
  try { seen = JSON.parse(localStorage.getItem(STORE_KEY) || "{}") || {}; } catch (_) { seen = {}; }

  let enabled = false;
  try { enabled = localStorage.getItem(ON_KEY) === "1"; } catch (_) { enabled = false; }

  function setEnabled(on) {
    enabled = on;
    try { on ? localStorage.setItem(ON_KEY, "1") : localStorage.removeItem(ON_KEY); } catch (_) {}
  }

  let active = null; // { key, steps, index, layer }
  let pending = null;
  let lastKey = "";

  function markSeen(key) {
    seen[key] = true;
    try { localStorage.setItem(STORE_KEY, JSON.stringify(seen)); } catch (_) {}
  }

  function reduced() {
    return matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function sceneKey(scene, room) {
    if (!scene) return "";
    if (scene === "home") return "home";
    if (scene === "lobby") return "lobby";
    if (scene === "pick") return "pick";
    if (scene === "draw") return "draw";
    if (/^second_screening-(swipe|list)$/.test(scene)) return "round2";
    if (scene === "screening" || /^voting-(swipe|list)$/.test(scene)) return "vote";
    if (/-waiting$/.test(scene) && room?.isHost) return "waiting";
    return "";
  }

  function targetFor(step) {
    if (!step.sel) return null;
    let el = document.querySelector(step.sel);
    for (let i = 0; el && i < (step.up || 0); i += 1) el = el.parentElement;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    return rect.width && rect.height ? el : null;
  }

  function usableSteps(key) {
    return (TOURS[key] || []).filter((step) => !step.sel || targetFor(step));
  }

  function escape(text) {
    return String(text).replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));
  }

  function mascot(face) {
    return window.EatMascot ? window.EatMascot.renderSvg({ face, size: 58 }) : "";
  }

  function close(markAsSeen = true) {
    if (!active) return;
    const { key, layer, onKey, onMove } = active;
    if (markAsSeen) markSeen(key);
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("resize", onMove);
    window.removeEventListener("scroll", onMove, true);
    document.body.classList.remove("guide-open");
    if (reduced()) layer.remove();
    else {
      layer.classList.add("is-leaving");
      setTimeout(() => layer.remove(), 220);
    }
    active = null;
  }

  function place() {
    if (!active) return;
    const step = active.steps[active.index];
    const { layer } = active;
    const spot = layer.querySelector(".guide-spot");
    const bubble = layer.querySelector(".guide-bubble");
    const target = targetFor(step);
    const vw = innerWidth;
    const vh = innerHeight;
    if (!target) {
      spot.classList.add("is-empty");
      Object.assign(spot.style, { top: `${vh / 2}px`, left: `${vw / 2}px`, width: "0px", height: "0px" });
      bubble.style.top = `${Math.max(16, (vh - bubble.offsetHeight) / 2)}px`;
      bubble.dataset.side = "center";
      return;
    }
    spot.classList.remove("is-empty");
    const r = target.getBoundingClientRect();
    const pad = 8;
    const top = Math.max(6, r.top - pad);
    const bottom = Math.min(vh - 6, r.bottom + pad);
    Object.assign(spot.style, {
      top: `${top}px`, left: `${Math.max(6, r.left - pad)}px`,
      width: `${Math.min(vw - 12, r.width + pad * 2)}px`, height: `${Math.max(24, bottom - top)}px`
    });
    const h = bubble.offsetHeight;
    const below = vh - bottom;
    if (below >= h + 18) {
      bubble.style.top = `${bottom + 14}px`;
      bubble.dataset.side = "below";
    } else if (top >= h + 18) {
      bubble.style.top = `${top - h - 14}px`;
      bubble.dataset.side = "above";
    } else {
      bubble.style.top = `${Math.max(12, vh - h - 16)}px`;
      bubble.dataset.side = "inside";
    }
  }

  function show(index) {
    if (!active) return;
    active.index = index;
    const step = active.steps[index];
    const total = active.steps.length;
    const last = index === total - 1;
    const target = targetFor(step);
    if (target) target.scrollIntoView({ block: "center", behavior: "instant" });
    const bubble = active.layer.querySelector(".guide-bubble");
    bubble.innerHTML = `
      <div class="guide-titlebar">
        <span>GUIDE.EXE · ${index + 1}/${total}</span>
        <button type="button" class="guide-x" data-guide="skip" aria-label="跳过引导">×</button>
      </div>
      <div class="guide-body">
        <div class="guide-mascot">${mascot(step.face || "bean")}</div>
        <div class="guide-copy">
          <h2 id="guide-title">${escape(step.title)}</h2>
          <p>${escape(step.text)}</p>
        </div>
      </div>
      <div class="guide-foot">
        <span class="guide-dots" aria-hidden="true">${active.steps.map((_, i) => `<i class="${i === index ? "on" : ""}"></i>`).join("")}</span>
        ${index > 0 ? '<button type="button" class="guide-btn ghost" data-guide="back">上一步</button>' : '<button type="button" class="guide-btn ghost" data-guide="skip">跳过</button>'}
        <button type="button" class="guide-btn" data-guide="next">${last ? "知道啦" : "下一步"}</button>
      </div>`;
    if (!reduced()) {
      bubble.classList.remove("is-pop");
      void bubble.offsetWidth;
      bubble.classList.add("is-pop");
    }
    requestAnimationFrame(place);
    bubble.querySelector('[data-guide="next"]').focus({ preventScroll: true });
  }

  function start(key, steps) {
    close(false);
    const layer = document.createElement("div");
    layer.className = "guide-layer";
    layer.setAttribute("role", "dialog");
    layer.setAttribute("aria-modal", "true");
    layer.setAttribute("aria-labelledby", "guide-title");
    layer.innerHTML = '<div class="guide-spot" aria-hidden="true"></div><section class="guide-bubble"></section>';
    document.body.appendChild(layer);
    document.body.classList.add("guide-open");
    const onKey = (event) => {
      // 引导打开时拦下方向键，避免底下的卡片被滑走。
      if (event.key === "Escape") { event.preventDefault(); event.stopImmediatePropagation(); close(); }
      else if (event.key === "ArrowRight") { event.preventDefault(); event.stopImmediatePropagation(); next(); }
      else if (event.key === "ArrowLeft") { event.preventDefault(); event.stopImmediatePropagation(); if (active?.index) show(active.index - 1); }
      else if (event.key === "ArrowDown") { event.preventDefault(); event.stopImmediatePropagation(); }
      else if (event.key === "Tab") {
        const buttons = [...layer.querySelectorAll("button")];
        const i = buttons.indexOf(document.activeElement);
        event.preventDefault();
        buttons[(i + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length]?.focus();
      }
    };
    let frame = 0;
    const onMove = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => { frame = 0; place(); });
    };
    layer.addEventListener("click", (event) => {
      const action = event.target.closest("[data-guide]")?.dataset.guide;
      if (action === "skip") { setEnabled(false); close(); }
      else if (action === "back" && active?.index) show(active.index - 1);
      else if (action === "next") next();
    });
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, true);
    active = { key, steps, index: 0, layer, onKey, onMove };
    show(0);
  }

  function next() {
    if (!active) return;
    if (active.index >= active.steps.length - 1) close();
    else show(active.index + 1);
  }

  // 不挡操作的小提示：开箱动画进行中不打断，只在旁边冒一个便利贴，几秒后消失。
  function tip(key, step) {
    markSeen(key);
    const target = targetFor(step);
    if (!target) return;
    const note = document.createElement("div");
    note.className = "guide-tip";
    note.setAttribute("role", "status");
    note.innerHTML = `<div class="guide-mascot">${mascot(step.face || "bean")}</div><p><b>${escape(step.title)}</b>${escape(step.text)}</p>
      <button type="button" class="guide-x" aria-label="关闭提示">×</button>`;
    document.body.appendChild(note);
    const r = target.getBoundingClientRect();
    note.style.top = `${Math.min(innerHeight - note.offsetHeight - 16, Math.max(12, r.bottom + 10))}px`;
    const remove = () => {
      note.classList.add("is-leaving");
      setTimeout(() => note.remove(), 220);
    };
    note.querySelector("button").addEventListener("click", remove);
    setTimeout(remove, 6500);
  }

  // 每次页面渲染后调用。scene 是 app.js 的 mainScene()。
  function onRender({ scene, room, modalOpen }) {
    const key = sceneKey(scene, room);
    if (key !== lastKey) {
      lastKey = key;
      if (active && active.key !== key) close(false);
    }
    if (!enabled || !key || seen[key] || active || modalOpen) return;
    clearTimeout(pending);
    pending = setTimeout(() => {
      if (!enabled || lastKey !== key || seen[key] || active || document.querySelector("#modal-root > *")) return;
      const steps = usableSteps(key);
      if (!steps.length) return;
      if (steps[0].passive) tip(key, steps[0]);
      else start(key, steps);
    }, START_DELAY);
  }

  // 右上角「?」：重看当前页面的引导。当前页面没有引导时从首页那套讲起。
  function replay() {
    const key = lastKey && TOURS[lastKey] ? lastKey : "home";
    const steps = usableSteps(key).filter((step) => !step.passive);
    if (steps.length) start(key, steps);
    else if (TOURS[key]?.[0]?.passive) tip(key, TOURS[key][0]);
  }

  // 首页「新手引导」按钮：从头开启跟随模式，并立刻讲当前页面。
  function begin() {
    clearTimeout(pending);
    if (active) close(false);
    reset();
    setEnabled(true);
    replay();
  }

  function reset() {
    seen = {};
    try { localStorage.removeItem(STORE_KEY); } catch (_) {}
  }

  window.EatGuide = { onRender, replay, begin, reset, isOpen: () => Boolean(active) };
})();
