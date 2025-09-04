// server.js
import express from "express";
import bodyParser from "body-parser";
import crypto from "crypto";
import cors from "cors";
import { createServer } from "http";
import { Server as SocketIOServer } from "socket.io";

const PORT = process.env.PORT || 8080;
const SHOPIFY_API_SECRET = process.env.SHOPIFY_API_SECRET || ""; // fylls i på hosten
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || "*";

// --- enkel minnes-lagring (för demo) ---
let goal = 100000;            // ditt omsättningsmål (SEK)
let totalRevenue = 0;         // hur mycket du har nått
let recentOrders = [];        // senaste 10 ordrar

const app = express();
const server = createServer(app);
const io = new SocketIOServer(server, {
  cors: { origin: ALLOWED_ORIGIN, methods: ["GET","POST"] }
});

// Viktigt: Shopify-webhook behöver rå body för HMAC-kontroll
app.use("/webhook/orders-paid", bodyParser.raw({ type: "*/*" }));
app.use(cors());
app.use(express.json());

// HMAC-verifiering
function verifyShopifyHmac(req) {
  const hmacHeader = req.get("X-Shopify-Hmac-Sha256") || "";
  const digest = crypto
    .createHmac("sha256", SHOPIFY_API_SECRET)
    .update(req.body, "utf8")
    .digest("base64");
  try {
    return crypto.timingSafeEqual(Buffer.from(hmacHeader), Buffer.from(digest));
  } catch {
    return false;
  }
}

// Frontend hämtar startläge
app.get("/api/state", (req, res) => {
  res.json({ goal, totalRevenue, recentOrders });
});

// Sätt mål (kan kallas från din webbsida)
app.post("/api/goal", (req, res) => {
  if (typeof req.body.goal !== "number" || req.body.goal <= 0) {
    return res.status(400).json({ error: "Ogiltigt mål" });
  }
  goal = req.body.goal;
  io.emit("goal:update", { goal });
  res.json({ ok: true, goal });
});

// Shopify skickar hit när order är betald
app.post("/webhook/orders-paid", (req, res) => {
  if (!SHOPIFY_API_SECRET) return res.status(500).send("Missing secret");
  if (!verifyShopifyHmac(req)) return res.status(401).send("Invalid HMAC");

  const payload = JSON.parse(req.body.toString("utf8"));
  const amount = Number(payload.current_total_price || payload.total_price || 0);
  const currency = payload.currency || "SEK";
  const name = payload?.customer ? `${payload.customer.first_name || ""} ${payload.customer.last_name || ""}`.trim() : "Kund";

  totalRevenue += amount;
  recentOrders = [{ id: payload.id, amount, currency, name, at: new Date().toISOString() }, ...recentOrders].slice(0, 10);

  io.emit("order:new", { id: payload.id, amount, currency, name, totalRevenue });

  res.status(200).send("ok");
});

server.listen(PORT, () => console.log("Listening on", PORT));
