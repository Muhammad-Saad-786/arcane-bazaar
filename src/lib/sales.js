export function summarizeSales(orders, now) {
  const days = Array.from({ length: 30 }, (_, i) => ({
    date: new Date(now - (29 - i) * 86400000).toISOString().slice(0, 10),
    count: 0,
    cents: 0,
  }));
  const dates = new Map(days.map((day) => [day.date, day]));
  const games = new Map();
  const categories = new Map();
  const buyers = new Set();
  let count = 0;
  let total = 0;
  for (const order of orders) {
    if (
      order.status !== "completed" ||
      order.escrow_status !== "released" ||
      order.currency !== "USD"
    )
      continue;
    const cents = Math.round(Number(order.amount) * 100);
    if (!Number.isSafeInteger(cents) || cents <= 0) continue;
    count++;
    total += cents;
    if (order.buyer_id) buyers.add(order.buyer_id);
    const game = order.listing?.game?.name || "Other";
    const category = order.listing?.category?.name || "Other";
    games.set(game, (games.get(game) || 0) + cents);
    categories.set(category, (categories.get(category) || 0) + cents);
    const timestamp = Date.parse(order.escrow_released_at || order.created_at);
    const day =
      Number.isFinite(timestamp) &&
      dates.get(new Date(timestamp).toISOString().slice(0, 10));
    if (day) {
      day.count++;
      day.cents += cents;
    }
  }
  const top = (map) =>
    [...map]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name, amount]) => [name, amount / 100]);
  return {
    days,
    total: total / 100,
    count,
    buyers: buyers.size,
    topGames: top(games),
    topCategories: top(categories),
  };
}
