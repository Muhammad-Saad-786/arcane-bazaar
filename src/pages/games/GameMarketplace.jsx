import { Navigate, useParams, useSearchParams } from "react-router-dom";

// Keep existing links working while sharing the main catalog and filter controls.
export default function GameMarketplace() {
  const { gameSlug } = useParams();
  const [search] = useSearchParams();
  const params = new URLSearchParams(search);
  params.set("game", gameSlug);
  if (params.get("category") === "accounts") {
    params.delete("category");
    params.set("type","account");
  }
  return <Navigate to={"/marketplace?" + params} replace />;
}
