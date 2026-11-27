(() => {
  const tags = ["noodles", "fast_serve", "hot_soup", "rice_curry", "spicy", "healthy"];

  function restaurantFeatures(restaurant) {
    return ["cuisine_" + restaurant.cuisine, ...(restaurant.moodTags || []).filter((tag) => tags.includes(tag))];
  }

  function learnTaste(visits, restaurants) {
    const catalog = new Map(restaurants.map((restaurant) => [restaurant.id, restaurant]));
    const totals = new Map();
    for (const { id, rating } of visits) {
      const restaurant = catalog.get(id);
      if (!restaurant || !Number.isInteger(rating) || rating < 1 || rating > 5) continue;
      for (const key of restaurantFeatures(restaurant)) {
        const tally = totals.get(key) || { sum: 0, count: 0 };
        tally.sum += rating - 3;
        tally.count += 1;
        totals.set(key, tally);
      }
    }
    return Object.fromEntries([...totals].map(([key, { sum, count }]) => [key, Math.round(8 * sum / (count + 2))]));
  }

  function tasteScore(restaurant, profiles) {
    if (!profiles.length) return 0;
    const [cuisine, ...moods] = restaurantFeatures(restaurant);
    return profiles.reduce((total, profile) => {
      const moodsScore = moods.reduce((sum, key) => sum + (profile[key] || 0), 0) / Math.max(1, moods.length);
      return total + ((profile[cuisine] || 0) * 0.8 + moodsScore * 0.2) / 16;
    }, 0) / profiles.length;
  }

  function orderByTaste(restaurants, profiles, sample) {
    return restaurants.map((restaurant) => ({
      id: restaurant.id,
      rank: -Math.log(sample()) / Math.exp(2.2 * tasteScore(restaurant, profiles))
    })).sort((a, b) => a.rank - b.rank).map(({ id }) => id);
  }

  window.EatTaste = { learnTaste, tasteScore, orderByTaste };
})();
