let sequence = 0;

// Give each mount a separate topic. An earlier unsubscribe may still be in flight.
export function watchRows(
  client,
  table,
  column,
  id,
  onChange,
  onReady,
  events = ["INSERT", "UPDATE"],
) {
  const channel = client.channel("marketplace:" + table + ":" + ++sequence);
  let active = true;
  for (const event of events) {
    channel.on(
      "postgres_changes",
      {
        event,
        schema: "public",
        table,
        filter: column + "=eq." + id,
      },
      (payload) => {
        if (active && payload.new?.[column] === id) onChange(payload);
      },
    );
  }
  // A socket can join before Postgres Changes has registered the filters.
  // Reconcile only after the server confirms the database stream is ready.
  channel.on("system", {}, ({ extension, status }) => {
    if (active && extension === "postgres_changes" && status === "ok") onReady();
  });
  channel.subscribe();
  return () => {
    if (!active) return;
    active = false;
    void client.removeChannel(channel);
  };
}
