import { Helmet } from "react-helmet-async";

export default function SEO({ title, description, image }) {
  const siteName = "Zaza Store";
  const fullTitle = title?.includes(siteName) ? title : title
    ? `${title} | ${siteName}`
    : `${siteName} - Global Gaming Marketplace`;
  const desc =
    description ||
    "Compare gaming accounts, currency, top-ups, items and boosting services from independent sellers.";
  const origin =
    typeof window !== "undefined" ? window.location.origin : "https://zazastore.games";
  const img = new URL(image || "/logos/zaza-logomark.png", origin).href;

  return (
    <Helmet>
      <title>{fullTitle}</title>
      <meta name="description" content={desc} />
      <meta property="og:title" content={fullTitle} />
      <meta property="og:description" content={desc} />
      <meta property="og:image" content={img} />
      <meta property="og:type" content="website" />
      <meta name="twitter:card" content="summary_large_image" />
      <meta name="twitter:title" content={fullTitle} />
      <meta name="twitter:description" content={desc} />
      <meta name="twitter:image" content={img} />
    </Helmet>
  );
}
