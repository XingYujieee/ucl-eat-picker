(() => {
  // 口味模型：菜系 + 风味标签 + 菜品类别三类特征。
  // 每个特征保留 (sum, count) 充分统计量；分享到房间时只给取整后的分数。
  // 推荐时对每个特征从近似后验 N(mean, sigma^2 / (n + 1)) 抽一次样（Thompson sampling），
  // 用抽到的值给候选餐厅排序：数据少的特征波动大，所以"尝鲜"档会更常推到没吃过的类型。
  const MOOD_TAGS = ["noodles", "fast_serve", "hot_soup", "rice_curry", "spicy", "healthy"];

  const DISH_CATEGORIES = {
    beef_burger: "🍔 牛肉汉堡", chicken_burger: "🍔 鸡肉汉堡", plant_burger: "🌱 素汉堡",
    fried_chicken: "🍗 炸鸡", pizza: "🍕 披萨", pasta: "🍝 意面", sandwich_wrap: "🥪 三明治/卷饼",
    salad_bowl: "🥗 沙拉碗", steak_grill: "🥩 牛排烧烤", brunch_breakfast: "🍳 早午餐",
    fish_chips_british: "🐟 英式炸鱼", ramen: "🍜 拉面", udon_soba: "🍜 乌冬/荞麦面",
    sushi_sashimi: "🍣 寿司刺身", donburi_rice_bowl: "🍚 日式盖饭", japanese_curry: "🍛 日式咖喱",
    katsu_tempura: "🍤 炸猪排/天妇罗", bento: "🍱 便当", korean_bbq: "🥓 韩式烤肉",
    bibimbap: "🍲 石锅拌饭", korean_fried_chicken: "🍗 韩式炸鸡", korean_stew_noodles: "🥘 韩式汤锅/面",
    chinese_noodles: "🍜 中式面条", dumplings_bao: "🥟 饺子/包子", roast_meat_rice: "🍖 烧腊饭",
    chinese_stir_fry: "🥢 中式小炒", hotpot_malatang: "🫕 火锅/麻辣烫", dim_sum: "🥟 点心",
    sichuan_hunan: "🌶️ 川湘菜", rice_noodle_soup: "🍜 米线/粉", pho_vietnamese: "🍜 越南河粉",
    banh_mi: "🥖 越南法棍", thai_curry: "🍛 泰式咖喱", thai_noodles_rice: "🍜 泰式炒粉/炒饭",
    laksa_malaysian: "🍜 叻沙/马来菜", indian_curry: "🍛 印度咖喱", tandoori_grill: "🍢 印式烤肉",
    biryani: "🍚 印度香饭", dosa_south_indian: "🫓 南印度薄饼", indian_street_snack: "🥙 印度街头小吃",
    naan_bread: "🫓 馕", kebab_shawarma: "🥙 烤肉卷", mezze_falafel: "🧆 中东拼盘/炸豆丸",
    grilled_meat_platter: "🍖 烤肉拼盘", tacos_burrito: "🌮 塔可/卷饼", latin_grill: "🥩 拉美烤肉",
    african_stew: "🍲 非洲炖菜", poke_bowl: "🐟 波奇饭", dessert_bakery: "🍰 甜品烘焙",
    drinks_tea: "🧋 饮品", seafood_plate: "🦑 海鲜小盘/刺身", small_plates_snacks: "🧆 小食/前菜",
    european_mains: "🍖 欧陆主菜"
  };

  const FEATURE_LABELS = {
    cuisine_noodles: "🍜 粉面",
    cuisine_chinese_stirfry: "🥢 中式炒菜/烧腊",
    cuisine_japanese: "🍣 日料",
    cuisine_korean: "🥘 韩餐",
    cuisine_southeast_asian: "🥥 东南亚/咖喱",
    cuisine_western: "🍕 西式简餐",
    cuisine_south_asian: "🍛 印度/南亚",
    cuisine_mediterranean: "🫒 地中海/中东",
    cuisine_latin: "🌮 拉美",
    cuisine_african: "🍲 非洲",
    noodles: "面食偏好",
    fast_serve: "⚡ 快出餐",
    hot_soup: "🍲 热汤暖胃",
    rice_curry: "🍛 饭食咖喱",
    spicy: "🌶️ 辣味偏好",
    healthy: "🥗 清爽健康",
    ...Object.fromEntries(Object.entries(DISH_CATEGORIES).map(([id, label]) => ["dish_" + id, label]))
  };

  const FEEDBACK_TAGS = [
    { id: "tasty", label: "😋 味道惊艳", delta: 0.25, tone: "good" },
    { id: "portion", label: "🍚 分量扎实", delta: 0.15, tone: "good" },
    { id: "value", label: "💰 性价比高", delta: 0.2, tone: "good" },
    { id: "fast", label: "⚡ 出餐很快", delta: 0.1, feature: "fast_serve", tone: "good" },
    { id: "social", label: "🗣️ 适合聚餐", delta: 0.1, tone: "good" },
    { id: "pricey", label: "💸 偏贵不值", delta: -0.25, tone: "bad" },
    { id: "queue", label: "⏳ 排队太久", delta: -0.15, tone: "bad" },
    { id: "salty", label: "🧂 口味偏重/甜", delta: -0.2, tone: "bad" },
    { id: "cramped", label: "🪑 座位局促", delta: -0.1, tone: "bad" }
  ];

  // 三档推荐：sigma 控制抽样波动，novelty 给没吃过的店加分，beta 控制排序有多集中在高分店。
  const TASTE_MODES = {
    safe: { label: "稳妥", hint: "多推你们评价高的类型", sigma: 0.12, novelty: 0, beta: 3.2 },
    balanced: { label: "均衡", hint: "大多推喜欢的，偶尔换换口味", sigma: 0.35, novelty: 0.08, beta: 2.2 },
    explore: { label: "尝鲜", hint: "多推没吃过、数据少的类型", sigma: 0.7, novelty: 0.25, beta: 1.2 }
  };

  const PRIOR = 2;
  const SEED_WEIGHT = 2;
  const SHARED_COUNT = 3;
  const TAG_MAP = new Map(FEEDBACK_TAGS.map((item) => [item.id, item]));
  const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

  function dishCategories(restaurant) {
    return [...new Set((restaurant.signatureDishes || []).map((dish) => dish.category)
      .filter((id) => id && DISH_CATEGORIES[id]))];
  }

  function restaurantFeatures(restaurant) {
    return ["cuisine_" + restaurant.cuisine, ...(restaurant.moodTags || []).filter((tag) => MOOD_TAGS.includes(tag))];
  }

  function visitDelta(visit) {
    const base = visit.rating - 3;
    const prefShift = visit.preference === "boost" ? 0.45 : visit.preference === "avoid" ? -0.75 : 0;
    const tagShift = (Array.isArray(visit.tags) ? visit.tags : []).reduce(
      (sum, tagId) => sum + (TAG_MAP.get(tagId)?.delta || 0),
      0
    );
    return clamp(base + prefShift + clamp(tagShift, -0.5, 0.5), -2, 2);
  }

  function learnStats(visits, restaurants, seeds = []) {
    const catalog = new Map(restaurants.map((restaurant) => [restaurant.id, restaurant]));
    const totals = new Map();
    const add = (key, value, weight = 1) => {
      const tally = totals.get(key) || { sum: 0, count: 0 };
      tally.sum += value * weight;
      tally.count += weight;
      totals.set(key, tally);
    };

    for (const visit of visits) {
      const { id, rating } = visit || {};
      const restaurant = catalog.get(id);
      if (!restaurant || !Number.isInteger(rating) || rating < 1 || rating > 5) continue;
      const delta = visitDelta(visit);
      const features = new Set(restaurantFeatures(restaurant));
      for (const tagId of Array.isArray(visit.tags) ? visit.tags : []) {
        const extra = TAG_MAP.get(tagId)?.feature;
        if (extra) features.add(extra);
      }
      features.forEach((key) => add(key, delta));

      // 菜品类别：点名喜欢/不喜欢的菜优先；没点名就把这顿的分数分给本店所有菜品类别。
      const byName = new Map((restaurant.signatureDishes || []).map((dish) => [dish.name, dish.category]));
      const liked = [...(visit.likedDishes || []), ...(visit.dish ? [visit.dish] : [])]
        .map((name) => byName.get(name)).filter((cat) => DISH_CATEGORIES[cat]);
      const disliked = (visit.dislikedDishes || []).map((name) => byName.get(name)).filter((cat) => DISH_CATEGORIES[cat]);
      if (liked.length || disliked.length) {
        new Set(liked).forEach((cat) => add("dish_" + cat, Math.max(delta, 0.5)));
        new Set(disliked).forEach((cat) => add("dish_" + cat, Math.min(delta, -0.5)));
      } else {
        dishCategories(restaurant).forEach((cat) => add("dish_" + cat, delta, 0.6));
      }
    }

    // 照片墙冷启动：每选一类菜，相当于两顿"还不错"（+1）的记录。
    for (const cat of new Set(seeds)) {
      if (DISH_CATEGORIES[cat]) add("dish_" + cat, 1, SEED_WEIGHT);
    }
    return totals;
  }

  function learnTaste(visits, restaurants, seeds = []) {
    return Object.fromEntries(
      [...learnStats(visits, restaurants, seeds)].map(([key, { sum, count }]) => [
        key,
        clamp(Math.round((8 * sum) / (count + PRIOR)), -16, 16)
      ])
    );
  }

  // 自己的画像带样本量；同桌只分享了分数，按固定样本量 SHARED_COUNT 处理。
  function ownProfile(visits, restaurants, seeds = []) {
    return Object.fromEntries([...learnStats(visits, restaurants, seeds)].map(([key, { sum, count }]) =>
      [key, { mean: clamp(sum / (count + PRIOR) / 2, -1, 1), n: count }]));
  }

  function sharedProfile(scores) {
    return Object.fromEntries(Object.entries(scores || {})
      .filter(([, score]) => Number.isFinite(score))
      .map(([key, score]) => [key, { mean: clamp(score / 16, -1, 1), n: SHARED_COUNT }]));
  }

  function normalSampler(sample) {
    return () => Math.sqrt(-2 * Math.log(sample())) * Math.cos(2 * Math.PI * sample());
  }

  function utility(restaurant, profiles, draw) {
    const [cuisine, ...moods] = restaurantFeatures(restaurant);
    const dishes = dishCategories(restaurant).map((cat) => "dish_" + cat);
    return profiles.reduce((total, profile) => {
      const cuisineValue = draw(profile, cuisine);
      const moodValue = moods.reduce((sum, key) => sum + draw(profile, key), 0) / Math.max(1, moods.length);
      const dishValue = dishes.length ? Math.max(...dishes.map((key) => draw(profile, key))) : cuisineValue;
      return total + 0.45 * cuisineValue + 0.35 * dishValue + 0.2 * moodValue;
    }, 0) / profiles.length;
  }

  // 兼容旧接口：不抽样的期望分数，范围约 [-1, 1]。
  function tasteScore(restaurant, profiles) {
    if (!profiles.length) return 0;
    const normalized = profiles.map((p) => (Object.values(p)[0]?.mean !== undefined ? p : sharedProfile(p)));
    return utility(restaurant, normalized, (profile, key) => profile[key]?.mean || 0);
  }

  function orderByTaste(restaurants, profiles, sample, options = {}) {
    const mode = TASTE_MODES[options.mode] || TASTE_MODES.balanced;
    const visited = options.visitedIds || new Set();
    const normalized = profiles.map((p) => (Object.values(p)[0]?.mean !== undefined ? p : sharedProfile(p)));
    const normal = normalSampler(sample);
    return restaurants.map((restaurant) => {
      // 每家店独立抽样，同一家店内的同一特征只抽一次。
      const cache = new Map();
      const draw = (profile, key) => {
        const cacheKey = normalized.indexOf(profile) + ":" + key;
        if (!cache.has(cacheKey)) {
          const stat = profile[key] || { mean: 0, n: 0 };
          cache.set(cacheKey, stat.mean + normal() * mode.sigma / Math.sqrt(stat.n + 1));
        }
        return cache.get(cacheKey);
      };
      const score = (normalized.length ? utility(restaurant, normalized, draw) : 0)
        + (visited.has(restaurant.id) ? 0 : mode.novelty);
      return { id: restaurant.id, rank: -Math.log(sample()) / Math.exp(mode.beta * score) };
    }).sort((a, b) => a.rank - b.rank).map(({ id }) => id);
  }

  function summarizeVisits(visits, restaurants) {
    const catalog = new Map(restaurants.map((restaurant) => [restaurant.id, restaurant]));
    const byRestaurant = new Map();
    let ratedCount = 0;
    let ratingSum = 0;
    let spendCount = 0;
    let spendSum = 0;
    const pending = [];

    for (const visit of visits) {
      if (!visit?.id || !catalog.has(visit.id)) continue;
      const isRated = Number.isInteger(visit.rating) && visit.rating >= 1 && visit.rating <= 5;
      if (!isRated) {
        pending.push(visit);
        continue;
      }
      ratedCount += 1;
      ratingSum += visit.rating;
      if (Number.isFinite(visit.spend) && visit.spend > 0) {
        spendCount += 1;
        spendSum += visit.spend;
      }
      let entry = byRestaurant.get(visit.id);
      if (!entry) {
        entry = {
          id: visit.id,
          count: 0,
          ratingSum: 0,
          latest: visit,
          likedDishes: new Set(),
          dislikedDishes: new Set(),
          tags: new Set()
        };
        byRestaurant.set(visit.id, entry);
      }
      entry.count += 1;
      entry.ratingSum += visit.rating;
      (Array.isArray(visit.likedDishes) ? visit.likedDishes : []).forEach((d) => entry.likedDishes.add(d));
      (Array.isArray(visit.dislikedDishes) ? visit.dislikedDishes : []).forEach((d) => entry.dislikedDishes.add(d));
      if (visit.dish) entry.likedDishes.add(visit.dish);
      (Array.isArray(visit.tags) ? visit.tags : []).forEach((t) => entry.tags.add(t));
    }

    const favoriteIds = new Set();
    const avoidIds = new Set();
    for (const [id, entry] of byRestaurant) {
      entry.avgRating = Number((entry.ratingSum / entry.count).toFixed(1));
      entry.preference = entry.latest.preference || (entry.avgRating >= 4.5 ? "boost" : entry.avgRating <= 1.5 ? "avoid" : "normal");
      if (entry.preference === "avoid" || entry.latest.rating === 1) avoidIds.add(id);
      else if (entry.preference === "boost" || entry.avgRating >= 4.5) favoriteIds.add(id);
    }

    return {
      ratedCount,
      pending,
      avgRating: ratedCount ? Number((ratingSum / ratedCount).toFixed(1)) : 0,
      avgSpend: spendCount ? Number((spendSum / spendCount).toFixed(1)) : 0,
      favoriteIds,
      avoidIds,
      byRestaurant
    };
  }

  window.EatTaste = {
    DISH_CATEGORIES,
    FEATURE_LABELS,
    FEEDBACK_TAGS,
    TASTE_MODES,
    dishCategories,
    learnTaste,
    ownProfile,
    sharedProfile,
    summarizeVisits,
    tasteScore,
    orderByTaste
  };
})();
