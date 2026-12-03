(function () {
  const FORTUNES = [
    { rank: "大吉", text: "大吉 · 宜吃面 · 忌纠结", sub: "第一眼看顺眼的店直接冲，今天不踩雷！" },
    { rank: "中吉", text: "中吉 · 宜拼桌 · 忌排队", sub: "叫上朋友热热闹闹吃一顿，避开网红长队。" },
    { rank: "小吉", text: "小吉 · 宜加辣 · 忌减肥", sub: "碳水配重口最治愈，卡路里明天再算。" },
    { rank: "吉", text: "吉 · 宜尝新 · 忌外卖", sub: "去没吃过的街角小店坐坐，会有小惊喜。" }
  ];

  const CARD_THEMES = [
    { key: "yellow", bar: "#FFE45C", bg: "#FFF6C8", dishBg: "#FFFDF0", accent: "#E9A04B" },
    { key: "mint", bar: "#7FE3C8", bg: "#DDF8EF", dishBg: "#F2FCF8", accent: "#3BA98C" },
    { key: "sky", bar: "#9ED8FF", bg: "#E2F3FF", dishBg: "#F3FAFF", accent: "#4A90C8" },
    { key: "pink", bar: "#FFB3D9", bg: "#FFE8F3", dishBg: "#FFF5FA", accent: "#E05297" },
    { key: "lavender", bar: "#C9B8FF", bg: "#EFEAFF", dishBg: "#F8F6FF", accent: "#7A4DFF" }
  ];

  function escapeAttr(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function cleanCopy(str) {
    if (!str) return "";
    return String(str)
      .replace(/距\s*UCL\s*主图/gi, "距学校")
      .replace(/UCL\s*周边步行圈/gi, "学校步行圈")
      .replace(/UCL\s*步行圈/gi, "学校步行圈")
      .replace(/UCL\s*周边/gi, "学校周边")
      .replace(/\bUCL\b\s*/g, "");
  }

  function jpgTitle(restaurant) {
    const stopWords = new Set(["RESTAURANT", "KITCHEN", "LONDON", "FITZROVIA", "BLOOMSBURY", "TOTTENHAM", "COURT", "ROAD", "STREET", "CHARLOTTE", "GOODGE", "WARREN", "EUSTON", "SOHO", "BY", "AND", "THE"]);
    const tokens = String(restaurant?.name || restaurant?.nameZh || "FOOD_SPOT")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\([^)]*\)/g, "")
      .replace(/['’.&-]/g, " ")
      .toUpperCase()
      .split(/[^A-Z0-9]+/)
      .filter(Boolean);
    const picked = [];
    for (const tok of tokens) {
      if (picked.length >= 1 && stopWords.has(tok)) break;
      const candidate = [...picked, tok].join("_");
      if (picked.length >= 1 && candidate.length > 15) break;
      picked.push(tok);
      if (picked.length >= 2 || candidate.length >= 12) break;
    }
    const stem = (picked.join("_") || tokens[0] || "SPOT").slice(0, 15).replace(/_+$/g, "");
    return `${stem}.JPG`;
  }

  function cardTheme(restaurant, fallbackIndex = 0) {
    if (!restaurant) return CARD_THEMES[0];
    const cuisine = restaurant.cuisine || "";
    if (cuisine === "western" || cuisine === "latin") return CARD_THEMES[0];
    if (cuisine === "noodles" || cuisine === "chinese_stirfry") return CARD_THEMES[1];
    if (cuisine === "southeast_asian" || cuisine === "south_asian") return CARD_THEMES[2];
    if (cuisine === "japanese" || cuisine === "korean") return CARD_THEMES[3];
    const hash = Array.from(String(restaurant.id || fallbackIndex)).reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
    return CARD_THEMES[hash % CARD_THEMES.length];
  }

  function faceMarkup(face) {
    switch (face) {
      case "happy":
        return `
          <g class="m-face f-happy">
            <path d="M40 88 Q48 78 56 88" fill="none" stroke="#111" stroke-width="4.6" stroke-linecap="round"/>
            <path d="M76 88 Q84 78 92 88" fill="none" stroke="#111" stroke-width="4.6" stroke-linecap="round"/>
            <path d="M54 95 H78 Q78 110 66 110 Q54 110 54 95 Z" fill="#E8336F" stroke="#111" stroke-width="4" stroke-linejoin="round"/>
            <path d="M60 106 Q66 102 72 106" fill="none" stroke="#FF8EB5" stroke-width="3" stroke-linecap="round"/>
          </g>`;
      case "wow":
        return `
          <g class="m-face f-wow">
            <circle cx="48" cy="85" r="7" fill="#111"/>
            <circle cx="45.8" cy="82.6" r="2.4" fill="#FFF"/>
            <circle cx="84" cy="85" r="7" fill="#111"/>
            <circle cx="81.8" cy="82.6" r="2.4" fill="#FFF"/>
            <ellipse cx="66" cy="102" rx="7.5" ry="9.5" fill="#E8336F" stroke="#111" stroke-width="4"/>
          </g>`;
      case "wink":
        return `
          <g class="m-face f-wink">
            <ellipse cx="48" cy="86" rx="5.3" ry="6.4" fill="#111"/>
            <circle cx="46.2" cy="83.6" r="2.1" fill="#FFF"/>
            <path d="M76 86 Q84 80 92 87" fill="none" stroke="#111" stroke-width="4.6" stroke-linecap="round"/>
            <path d="M55 97 Q66 104 77 97" fill="none" stroke="#111" stroke-width="4" stroke-linecap="round"/>
            <path d="M64 100 Q69 110 74 99 Z" fill="#E8336F" stroke="#111" stroke-width="3.4" stroke-linejoin="round"/>
          </g>`;
      case "star":
        return `
          <g class="m-face f-star">
            <polygon points="48,74 51,81 59,81.5 53,86.5 55,94 48,89.8 41,94 43,86.5 37,81.5 45,81" fill="#FFE45C" stroke="#111" stroke-width="3.4" stroke-linejoin="round"/>
            <polygon points="84,74 87,81 95,81.5 89,86.5 91,94 84,89.8 77,94 79,86.5 73,81.5 81,81" fill="#FFE45C" stroke="#111" stroke-width="3.4" stroke-linejoin="round"/>
            <path d="M55 96 H77 Q77 110 66 110 Q55 110 55 96 Z" fill="#E8336F" stroke="#111" stroke-width="4" stroke-linejoin="round"/>
          </g>`;
      case "sad":
        return `
          <g class="m-face f-sad">
            <path d="M39 81 L53 76" fill="none" stroke="#111" stroke-width="4" stroke-linecap="round"/>
            <path d="M93 81 L79 76" fill="none" stroke="#111" stroke-width="4" stroke-linecap="round"/>
            <ellipse cx="48" cy="88" rx="4.6" ry="5.3" fill="#111"/>
            <circle cx="46.5" cy="86.2" r="1.8" fill="#FFF"/>
            <ellipse cx="84" cy="88" rx="4.6" ry="5.3" fill="#111"/>
            <circle cx="82.5" cy="86.2" r="1.8" fill="#FFF"/>
            <path d="M56 105 Q66 96 76 105" fill="none" stroke="#111" stroke-width="4" stroke-linecap="round"/>
          </g>`;
      case "dizzy":
        return `
          <g class="m-face f-dizzy">
            <path d="M41 80 L54 91 M54 80 L41 91" fill="none" stroke="#111" stroke-width="4.2" stroke-linecap="round"/>
            <path d="M78 80 L91 91 M91 80 L78 91" fill="none" stroke="#111" stroke-width="4.2" stroke-linecap="round"/>
            <path d="M53 102 Q59.5 96 66 102 T79 102" fill="none" stroke="#111" stroke-width="4" stroke-linecap="round"/>
          </g>`;
      case "determined":
        return `
          <g class="m-face f-determined">
            <path d="M39 76 L55 82" fill="none" stroke="#111" stroke-width="4.4" stroke-linecap="round"/>
            <path d="M93 76 L77 82" fill="none" stroke="#111" stroke-width="4.4" stroke-linecap="round"/>
            <ellipse cx="48" cy="88" rx="5.2" ry="5.8" fill="#111"/>
            <circle cx="46.4" cy="86" r="2" fill="#FFF"/>
            <ellipse cx="84" cy="88" rx="5.2" ry="5.8" fill="#111"/>
            <circle cx="82.4" cy="86" r="2" fill="#FFF"/>
            <path d="M56 101 Q67 106 77 97" fill="none" stroke="#111" stroke-width="4.2" stroke-linecap="round"/>
          </g>`;
      case "nervous":
        return `
          <g class="m-face f-nervous">
            <path d="M39 80 L53 76" fill="none" stroke="#111" stroke-width="3.8" stroke-linecap="round"/>
            <path d="M93 80 L79 76" fill="none" stroke="#111" stroke-width="3.8" stroke-linecap="round"/>
            <circle cx="48" cy="87" r="5.5" fill="#111"/>
            <circle cx="46.4" cy="85" r="2" fill="#FFF"/>
            <circle cx="84" cy="87" r="5.5" fill="#111"/>
            <circle cx="82.4" cy="85" r="2" fill="#FFF"/>
            <path d="M54 103 Q60 98 66 103 T78 103" fill="none" stroke="#111" stroke-width="3.8" stroke-linecap="round"/>
            <path d="M106 58 Q115 71 106 77 Q97 71 106 58 Z" fill="#9ED8FF" stroke="#111" stroke-width="3.6" stroke-linejoin="round"/>
          </g>`;
      case "bean":
      default:
        return `
          <g class="m-face f-bean">
            <g class="m-eyes">
              <ellipse cx="48" cy="86" rx="5.3" ry="6.4" fill="#111"/>
              <circle cx="46.2" cy="83.5" r="2.1" fill="#FFF"/>
              <ellipse cx="84" cy="86" rx="5.3" ry="6.4" fill="#111"/>
              <circle cx="82.2" cy="83.5" r="2.1" fill="#FFF"/>
            </g>
            <path d="M57 98 Q61.5 103.5 66 98 Q70.5 103.5 75 98" fill="none" stroke="#111" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
          </g>`;
    }
  }

  function renderSvg({ face = "bean", size = 96, className = "", showTicket = true, open = false } = {}) {
    return `<svg class="mascot-svg ${open ? "is-open" : ""} ${escapeAttr(className)}" width="${Number(size) || 96}" height="${Math.round(((Number(size) || 96) * 136) / 132)}" viewBox="0 0 132 136" aria-hidden="true">
      <g transform="translate(4, 5)">
        <rect x="16" y="34" width="100" height="24" rx="11" fill="#111"/>
        <path d="M26 54 Q21 54 19 62 L14 112 Q13 124 26 124 L106 124 Q119 124 118 112 L113 62 Q111 54 106 54 Z" fill="#111"/>
      </g>
      <path d="M26 54 Q21 54 19 62 L14 112 Q13 124 26 124 L106 124 Q119 124 118 112 L113 62 Q111 54 106 54 Z" fill="#FF6FB5" stroke="#111" stroke-width="5" stroke-linejoin="round"/>
      <path d="M30 73 Q32 63 44 63" fill="none" stroke="#FFF" stroke-width="4.5" stroke-linecap="round" opacity="0.78"/>
      <ellipse cx="35" cy="96" rx="8.5" ry="5" fill="#FF3D8B" opacity="0.45"/>
      <ellipse cx="97" cy="96" rx="8.5" ry="5" fill="#FF3D8B" opacity="0.45"/>
      ${faceMarkup(face)}
      <g class="mascot-lid">
        <rect x="16" y="34" width="100" height="24" rx="11" fill="#FFE45C" stroke="#111" stroke-width="5"/>
        <path d="M28 41 H48" fill="none" stroke="#FFF" stroke-width="3.5" stroke-linecap="round" opacity="0.82"/>
        <rect x="46" y="42" width="40" height="7" rx="3.5" fill="#111"/>
        ${showTicket ? `<g class="mascot-peek" transform="translate(68, 43) rotate(14)">
          <rect x="-12" y="-24" width="24" height="23" rx="3" fill="#FFF" stroke="#111" stroke-width="4"/>
          <rect x="-7" y="-17" width="14" height="5" rx="1.5" fill="#FF4FA3"/>
        </g>` : ""}
      </g>
    </svg>`;
  }

  window.EatMascot = {
    FORTUNES,
    CARD_THEMES,
    cleanCopy,
    jpgTitle,
    cardTheme,
    faceMarkup,
    renderSvg
  };
})();
