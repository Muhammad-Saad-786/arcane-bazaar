import express from "express";
import cors from "cors";
import fetch from "node-fetch";
import { loadLocalEnv } from "./api/_lib/env.js";
import paymentConfigHandler from "./api/payments/config.js";
import checkoutHandler from "./api/payments/checkout.js";
import depositHandler from "./api/payments/deposit.js";
import refundHandler from "./api/payments/refund.js";
import connectHandler from "./api/payments/connect.js";
import adminPaymentsHandler from "./api/payments/admin.js";
import stripeWebhookHandler from "./api/stripe/webhook.js";

loadLocalEnv();

const app = express();
app.disable("x-powered-by");

// Mount raw-body Stripe webhook BEFORE express.json() so signature verification receives exact bytes.
app.post(
  "/api/stripe/webhook",
  express.raw({ type: "application/json", limit: "512kb" }),
  (req, res) => {
    if (Buffer.isBuffer(req.body)) req.rawBody = req.body;
    return stripeWebhookHandler(req, res);
  },
);

app.use(express.json({ limit: "64kb" }));

// Secure payment routes manage their own strict origin allowlist & security headers.
app.all("/api/payments/config", (req, res) => paymentConfigHandler(req, res));
app.all("/api/payments/checkout", (req, res) => checkoutHandler(req, res));
app.all("/api/payments/deposit", (req, res) => depositHandler(req, res));
app.all("/api/payments/refund", (req, res) => refundHandler(req, res));
app.all("/api/payments/connect", (req, res) => connectHandler(req, res));
app.all("/api/payments/admin", (req, res) => adminPaymentsHandler(req, res));

// Existing MLBB player lookup proxy
app.post("/api/check-player", cors(), async (req, res) => {
  try {
    const { userId, zoneId } = req.body;

    if (!userId || !zoneId) {
      return res
        .status(400)
        .json({ error: "User ID and Zone ID are required" });
    }

    console.log(`Checking player: ${userId} (${zoneId})`);

    const response = await fetch("https://order-sa.codashop.com/validate", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/plain, */*",
        Origin: "https://www.codashop.com",
        Referer: "https://www.codashop.com/",
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      },
      body: JSON.stringify({
        country: "PK",
        deviceId: "4eefb088-6f38-4297-9dc9-a29e2322a00e",
        gameCode: "mlbb",
        roleId: userId,
        serverId: zoneId,
        userId: userId,
        voucherTypeName: "MOBILE_LEGENDS",
        whiteLabelId: "0",
        zoneId: zoneId,
      }),
    });

    const data = await response.json();

    if (data.errorCode === "1003" || data.success === false) {
      const response2 = await fetch("https://order-sa.codashop.com/validate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/plain, */*",
          Origin: "https://www.codashop.com",
          Referer: "https://www.codashop.com/",
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        },
        body: JSON.stringify({
          country: "PK",
          deviceId: "4eefb088-6f38-4297-9dc9-a29e2322a00e",
          gameCode: "MOBILE_LEGENDS",
          userId: userId,
          zoneId: zoneId,
          voucherTypeName: "MOBILE_LEGENDS",
          whiteLabelId: "0",
        }),
      });

      const data2 = await response2.json();
      return res.json(data2);
    }

    res.json(data);
  } catch (error) {
    console.error("Error:", error);
    res.status(500).json({ error: error.message });
  }
});

const PORT = Number(process.env.PORT || 3001);
app.listen(PORT, () => {
  console.log(`API & payment server running on http://localhost:${PORT}`);
});
