// Render the signed-in screens with local state, without creating real accounts.
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { HelmetProvider } from "react-helmet-async";
import { createServer } from "vite";

const server = await createServer({
  configFile: false,
  appType: "custom",
  server: { middlewareMode: true, hmr: false, watch: null },
  envDir: false,
  cacheDir: "node_modules/.cache/security-screens",
  optimizeDeps: { noDiscovery: true },
  define: {
    "import.meta.env.VITE_SUPABASE_URL": JSON.stringify("http://127.0.0.1:54321"),
    "import.meta.env.VITE_SUPABASE_ANON_KEY": JSON.stringify("local-test-only"),
  },
});
try {
  const load = async (file) => (await server.ssrLoadModule("/src/" + file)).default;
  const store = await load("stores/useAuthStore.js");
  // Zustand reads the initial snapshot during server rendering.
  const seed = (state) => Object.assign(store.getInitialState(), state);
  const screen = async (file) =>
    renderToStaticMarkup(
      createElement(
        HelmetProvider,
        null,
        createElement(MemoryRouter, null, createElement(await load(file))),
      ),
    );
  seed({ user: { id: "local" }, assurance: { level: "aal1", factors: [] } });
  const settings = await screen("components/auth/AccountSecurity.jsx");
  assert.match(settings, /Set up authenticator/);
  assert.match(settings, /Sign out other sessions/);
  assert.match(await screen("pages/SafetyReview.jsx"), /Verify staff access/);
  assert.match(
    await screen("components/admin/AdminLayout.jsx"),
    /Staff Two-Factor Verification Required/,
  );
  seed({ assurance: { level: "aal1", required: true, factors: [{ id: "local" }] } });
  assert.match(
    await screen("components/auth/SessionChallenge.jsx"),
    /Six-digit authenticator code/,
  );
  seed({ assurance: { level: "aal2", factors: [{ id: "local", name: "My phone" }] } });
  assert.match(await screen("components/auth/AccountSecurity.jsx"), /My phone/);
  const staffReview = await screen("pages/SafetyReview.jsx");
  assert.match(staffReview, /Appeals/);
  assert.match(staffReview, /Payments/);
  const adminShell = await screen("components/admin/AdminLayout.jsx");
  assert.match(adminShell, /Zaza Admin/);
  assert.match(adminShell, /Payments &amp; Stripe/);
  assert.match(adminShell, /Disputes/);
  assert.match(await screen("pages/payment/PaymentCancel.jsx"), /Payment Cancelled/);
  assert.match(await screen("pages/payment/PaymentFailed.jsx"), /Payment Failed/);
  assert.match(await screen("components/ui/ThemeToggle.jsx"), /Switch to light mode/);
  assert.match(await screen("pages/dashboard/Loyalty.jsx"), /Available Loyalty Points/);
  console.log("Account security, admin, loyalty & payment screen checks passed");
} finally {
  await server.close();
}
