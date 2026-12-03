// 新页面里需要依次落下的"纸片"：主区域的直接子元素；很高的布局容器再往里拆一层。
function sceneBlocks(main, skip) {
  const limit = innerHeight + 40;
  const blocks = [];
  const visit = (parent, depth) => {
    for (const child of parent.children) {
      if (blocks.length >= 9) return;
      if (child === skip) continue;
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
      blocks.push({ element: child, height: rect.height });
    }
  };
  visit(main, 0);
  return blocks;
}

// Read layout and shadows together before starting any animations.
export function measureLanding(main, skip, preset) {
  const blocks = sceneBlocks(main, skip);
  const host = blocks.length <= 2 && preset.stagger
    ? blocks.find(({ height }) => height > 220)?.element : null;
  const body = host?.querySelector(":scope > .window-body") || host;
  const inner = body ? [...body.children].filter((element) => element.getBoundingClientRect().top < innerHeight).slice(0, 7) : [];
  return { inner, blocks: blocks.map(({ element }) => ({ element, shadow: getComputedStyle(element).boxShadow })) };
}

export function landBlocks({ inner, blocks }, preset, spring) {
  inner.forEach((element, index) => {
    element.animate([
      { opacity: 0, transform: preset.axis === "x" ? `translate3d(${Math.sign(preset.from) * 12}px, 0, 0)` : `translate3d(0, ${Math.sign(preset.from) * 10}px, 0)` },
      { opacity: 1, transform: "none" }
    ], { duration: 340, delay: preset.delay + 100 + index * 35, easing: spring, fill: "backwards" });
  });
  blocks.forEach(({ element, shadow }, index) => {
    const offset = preset.axis === "x" ? `translate3d(${preset.from}px, 0, 0)` : `translate3d(0, ${preset.from}px, 0)`;
    const start = { opacity: 0, transform: `${offset} scale(${preset.scale})` };
    const end = { opacity: 1, transform: "none" };
    // 纸片落桌：硬投影从贴紧到正常距离。只处理单层投影，避免插值出错。
    if (shadow && shadow !== "none" && !/\),/.test(shadow)) {
      start.boxShadow = shadow.replace(/-?\d+(\.\d+)?px/g, "0px");
      end.boxShadow = shadow;
    }
    element.animate([start, end], {
      duration: preset.duration,
      delay: preset.delay + Math.min(index, 6) * preset.stagger,
      easing: spring,
      fill: "backwards"
    });
  });
}


const observed = new Set();
let observer;

export function observeAmbientMotion(root) {
  if (typeof IntersectionObserver === "undefined") return;
  observer ??= new IntersectionObserver((entries) => {
    for (const entry of entries) entry.target.classList.toggle("motion-paused", !entry.isIntersecting);
  });
  for (const element of observed) {
    if (element.isConnected) continue;
    observer.unobserve(element);
    observed.delete(element);
  }
  root.querySelectorAll(".brand-mascot, #ballot-progress, [data-mascot-live], .is-gold-ticket, .packing-steps").forEach((element) => {
    if (observed.has(element)) return;
    observed.add(element);
    observer.observe(element);
  });
}

export function bindMotionVisibility() {
  const update = () => document.documentElement.classList.toggle("motion-hidden", document.hidden);
  document.addEventListener("visibilitychange", update);
  update();
}
