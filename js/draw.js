function seededPrng(seedInput) {
  let a = (Number(seedInput) >>> 0) || 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const REEL_FIRST = 2;

export function buildReel(size, winner, ticket) {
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

// Slow to zero at the peak, then settle back a fraction of a slot.
export function reelPosition(progress, stop, duration) {
  const settleStart = 1 - 200 / duration;
  const overshoot = 0.28;
  if (progress < settleStart) {
    const t = progress / settleStart;
    return REEL_FIRST + (stop - REEL_FIRST + overshoot) * (1 - (1 - t) ** 2.65);
  }
  const t = (progress - settleStart) / (1 - settleStart);
  return stop + overshoot * (1 - t * t * (3 - 2 * t));
}

export function createDrawControls(state, { ballotProgressContent, drawName, finishDraw, render, triggerMascotExpr }) {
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
    let width = 0;
    let step = 0;
    if (track) {
      const measure = () => {
        width = Number.parseFloat(getComputedStyle(track.firstElementChild).width);
        step = width + (Number.parseFloat(getComputedStyle(track).columnGap) || 0);
      };
      measure();
      // The track can resize while an iPad rotates or a desktop window is resized.
      const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => {
        measure();
        positionReel(draw.phase === "settled" ? 1 : reelProgress);
      }) : null;
      observer?.observe(track.firstElementChild);
      state.stopDrawResize = () => observer?.disconnect();
    }
    const meter = machine.querySelector("[data-draw-progress]");
    const resultButton = machine.querySelector('[data-action="show-draw-result"]');
    const status = machine.querySelector("[data-case-status]");
    const announcement = machine.querySelector("[data-draw-announcement]");
    const options = [...document.querySelectorAll("[data-draw-rest]")];
    let currentSlot = -1;
    let lastLabel = -1;
    const duration = draw.synced ? draw.revealAt - draw.rollingAt : draw.random ? state.drawDurationMs : 850;

    function paint(index) {
      const restId = draw.pool[index];
      options.forEach((row) => row.classList.toggle("current", row.dataset.drawRest === restId));
      draw.index = index;
    }

    function positionReel(progress) {
      const position = reelPosition(progress, draw.reel.stop, duration);
      track.style.transform = `translate3d(${-(position * step + width / 2)}px,0,0)`;
      const slot = Math.round(position);
      if (slot === currentSlot) return;
      track.children[currentSlot]?.classList.remove("current");
      track.children[slot]?.classList.add("current");
      if (currentSlot !== -1 && progress < 1) playCaseTick(progress);
      currentSlot = slot;
      if (draw.phase !== "sealed" && draw.reel.slots[slot] !== undefined) paint(draw.reel.slots[slot]);
    }

    let reelProgress = 0;
    if (track) {
      const currentProgress = Math.min(1, Math.max(0, (performance.now() - draw.started) / duration));
      reelProgress = draw.phase === "settled" ? 1 : draw.phase === "rolling" ? currentProgress : 0;
      positionReel(reelProgress);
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
        reelProgress = progress;
        if (track) positionReel(reelProgress);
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

  return { animateDraw, ensureCaseAudio };
}
