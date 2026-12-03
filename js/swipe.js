export function createSwipeControls(state, { mehScale, triggerMascotExpr, triggerQianxiangToast,
  reviewCandidate, applySwipeChoice, secondRound }) {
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
      gesture.threshold = Math.max(54, Math.min(92, box.width * 0.18));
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
        if (Math.abs(dy) > (event.pointerType === "touch" ? 13 : 9) && Math.abs(dy) > Math.abs(dx)) {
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
      const armed = Math.abs(dx) >= gesture.threshold;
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
      const { locked, offset, x, vx, threshold } = gesture;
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
        if (card.dataset.gesture !== "vote" || state.room?.status === secondRound) return;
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

  return { animateSwipeCommit, bindSwipeGesture };
}
