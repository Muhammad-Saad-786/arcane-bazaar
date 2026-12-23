export function StatementList({ dispute }) {
  return (
    <div className="space-y-3 text-sm break-words">
      <div className="bg-black/20 rounded-xl p-4">
        <p className="text-xs font-semibold text-amber-200 mb-2">Buyer dispute</p>
        <p className="font-medium">{dispute.reason}</p>
        <p className="whitespace-pre-wrap text-text-secondary">{dispute.description}</p>
      </div>
      {dispute.statements.map((s, i) => (
        <div key={i} className="pl-3 border-l-2 border-violet-400/40">
          <p className="text-xs text-violet-200">
            {s.side} &middot; {new Date(s.created_at).toLocaleString()}
          </p>
          <p className="whitespace-pre-wrap mt-1">{s.body}</p>
        </div>
      ))}
    </div>
  );
}
