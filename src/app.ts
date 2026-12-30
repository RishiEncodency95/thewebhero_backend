import mongoose from "mongoose";
import express, { Application } from "express";
import cors from "cors";
import helmet from "helmet";
import compression from "compression";
import cookieParser from "cookie-parser";
import morgan from "morgan";
import mongoSanitize from "express-mongo-sanitize";
import path from "node:path";

import { env, isProd } from "./config/env";
import { logger } from "./config/logger";
import { globalRateLimiter } from "./common/middlewares/rateLimiter.middleware";
import { errorHandler, notFoundHandler } from "./common/middlewares/error.middleware";
import v1Router from "./routes/v1";
import { UPLOAD_DIR, usesLocalDisk } from "./modules/media/storage";

const app: Application = express();

app.set("trust proxy", 1);

app.use(helmet());
app.use(
  cors({
    origin: [env.CLIENT_URL, env.ADMIN_URL],
    credentials: true,
  })
);
app.use(compression());
app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
app.use(mongoSanitize());

app.use(
  morgan(isProd ? "combined" : "dev", {
    stream: { write: (message) => logger.info(message.trim()) },
  })
);

// Local service covers are only exposed by the dev API using a loopback database.
const usesLocalServiceCovers = env.NODE_ENV === "development" &&
  /^mongodb:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?\//i.test(env.MONGO_URI);

if (usesLocalDisk || usesLocalServiceCovers) app.use(
  usesLocalDisk ? "/uploads" : "/uploads/service-covers",
  express.static(usesLocalDisk ? UPLOAD_DIR : path.join(UPLOAD_DIR, "service-covers"), {
    maxAge: "30d",
    immutable: true,
    index: false,
    setHeaders: (res) => {
      res.setHeader("Content-Security-Policy", "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
      res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
      res.setHeader("X-Content-Type-Options", "nosniff");
    },
  })
);

// Fail fast while the database is unreachable instead of letting every
// request hang until Mongoose gives up (~30s); clients fall back immediately.
app.use("/api/v1", (_req, res, next) => {
  if (mongoose.connection.readyState === 1) return next();
  res.status(503).json({ success: false, message: "Database unavailable, please try again shortly." });
});

app.use("/api/v1", globalRateLimiter, v1Router);

app.get("/health", (_req, res) => {
  const db = mongoose.connection.readyState === 1 ? "connected" : "unavailable";
  res.status(db === "connected" ? 200 : 503).json({ success: db === "connected", message: "TheWebHero API is running", db });
});

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
