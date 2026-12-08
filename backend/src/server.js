import express from "express";
import dotenv from "dotenv";
import { PrismaClient } from "@prisma/client";
import cookieParser from "cookie-parser";
import cors from "cors";
import rateLimit from "express-rate-limit";
import authRoutes from "./routes/auth.js";
import requestRoutes, { handleRequestError } from "./routes/requests.js";
import voucherRoutes, { handleVoucherError } from "./routes/vouchers.js";
import timesheetRoutes, { handleTimesheetError } from "./routes/timesheets.js";
import userRoutes, { handleUserError } from "./routes/users.js";
import cashbookRoutes, { handleCashbookError } from "./routes/cashbook.js";
import reportRoutes, { handleReportError } from "./routes/reports.js";
import { getRuntimeConfig } from "./utils/runtime-config.js";

dotenv.config({ override: false });
const runtimeConfig = getRuntimeConfig();
const app = express();
const prisma = new PrismaClient();
const PORT = process.env.PORT || 4000;
const HOST = process.env.HOST;

if (runtimeConfig.production) app.set("trust proxy", 1);
app.use(cors({
  origin: runtimeConfig.allowedOrigins,
  credentials: true
}));
app.use(express.json());
app.use(cookieParser());

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 20 });
app.use("/auth/login", authLimiter);
app.use("/auth/change-password", rateLimit({ windowMs: 15 * 60 * 1000, max: 10 }));

app.get("/health", async (req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: "ok", service: "leadup-finance-backend" });
  } catch {
    res.status(503).json({ status: "unavailable", service: "leadup-finance-backend" });
  }
});

app.get("/db-check", async (req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: "connected" });
  } catch {
    res.status(503).json({ status: "unavailable" });
  }
});

app.use("/auth", authRoutes);
app.use("/requests", requestRoutes);
app.use("/vouchers", voucherRoutes);
app.use("/timesheets", timesheetRoutes);
app.use("/users", userRoutes);
app.use("/cashbook", cashbookRoutes);
app.use("/reports", reportRoutes);
app.use(handleRequestError, handleVoucherError, handleTimesheetError, handleUserError, handleCashbookError, handleReportError);
app.use((error, req, res, next) => {
  console.error("Unhandled API error", { name: error?.name, code: error?.code });
  if (process.env.NODE_ENV === "test" && error?.code === "P2028") {
    console.error("Interactive transaction diagnostic", error.message);
  }
  res.status(500).json({ error: "Internal server error" });
});

const onListening = () => console.log(`Backend running on port ${PORT}`);
if (HOST) {
  app.listen(PORT, HOST, onListening);
} else {
  app.listen(PORT, onListening);
}
