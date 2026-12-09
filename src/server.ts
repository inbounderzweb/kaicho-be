import cluster from "node:cluster";
import os from "node:os";
import http from "node:http";
import app from "./app";
import { env } from "./config/env";
import { connectDatabase } from "./database/connection";
import { initSocket } from "./modules/notification/socket";
import { cleanupExpiredTemporaryMedia } from "./modules/media/mediaCleanup";
import { cancelStalePendingOrders } from "./modules/order/orderCleanup";
import { publishDueScheduledBlogs } from "./modules/blog/blogScheduler";
import { ensureUserAuthIndexes } from "./modules/auth/auth.indexes";
import { ensureCouponIndexes } from "./modules/coupon/coupon.indexes";
import { ensureOfferIndexes } from "./modules/offer/offer.indexes";
import { ensurePopupIndexes } from "./modules/popup/popup.indexes";
import { ensureInstagramPostIndexes } from "./modules/instagramPost/instagramPost.indexes";
import { ensureYouTubeVideoIndexes } from "./modules/youtubeVideo/youtubeVideo.indexes";
import { ensureInteractionIndexes } from "./modules/interaction/interaction.indexes";
import { ensureCampaignIndexes } from "./modules/campaign/campaign.indexes";
import { reconcilePurchaseEvents } from "./modules/interaction/interaction.tracking.service";
import { registerInteractionShutdownFlush } from "./modules/interaction/interaction.buffer";
import { backfillStructuredAddresses } from "./modules/address/address.migration";

const MEDIA_CLEANUP_INTERVAL_MS = 60 * 60 * 1000;
// More frequent than the media sweep because what's being held is stock, not
// disk — every minute an abandoned checkout stays open is a minute another
// customer can't buy that unit.
const ORDER_CLEANUP_INTERVAL_MS = 10 * 60 * 1000;
// A scheduled post going live a minute late is directly visible to readers, so
// this runs on the tightest interval of the three.
const BLOG_SCHEDULE_INTERVAL_MS = 60 * 1000;
// Repairs purchase events missed by a crash/failed write; idempotent, so a
// quiet sweep costs one small indexed query.
const PURCHASE_RECONCILE_INTERVAL_MS = 15 * 60 * 1000;

// The background jobs must run in exactly ONE process, never once per worker —
// otherwise N workers all race to cancel the same stale orders / publish the
// same posts. With clustering they run in the primary; single-process they
// run inline.
function startBackgroundJobs() {
  setInterval(() => {
    cleanupExpiredTemporaryMedia().catch((err) => {
      console.error("Media cleanup job failed:", err);
    });
  }, MEDIA_CLEANUP_INTERVAL_MS);

  setInterval(() => {
    cancelStalePendingOrders().catch((err) => {
      console.error("Order cleanup job failed:", err);
    });
  }, ORDER_CLEANUP_INTERVAL_MS);

  setInterval(() => {
    publishDueScheduledBlogs().catch((err) => {
      console.error("Scheduled-blog publish job failed:", err);
    });
  }, BLOG_SCHEDULE_INTERVAL_MS);

  setInterval(() => {
    reconcilePurchaseEvents().catch((err) => {
      console.error("Purchase-event recovery job failed:", err);
    });
  }, PURCHASE_RECONCILE_INTERVAL_MS);
}

async function startHttpServer() {
  await connectDatabase();
  // Built explicitly (rather than app.listen(...)) so Socket.IO can attach
  // to the same underlying server instead of opening a second port. Note:
  // with WEB_CONCURRENCY > 1 each cluster worker gets its own in-memory
  // Socket.IO instance with no shared adapter, so an admin socket connected
  // to worker A won't hear an immediate event from worker B. The admin
  // notification feed recovers these events through polling; a shared
  // adapter would make cross-worker delivery immediate as well.
  // Flush buffered interaction events on SIGTERM/SIGINT before exiting.
  registerInteractionShutdownFlush();
  const httpServer = http.createServer(app);
  initSocket(httpServer);
  httpServer.listen(env.port, () => {
    const who = cluster.isWorker ? `worker ${process.pid}` : "server";
    console.log(`Kaicho backend ${who} listening on http://localhost:${env.port}`);
  });
}

async function bootstrap() {
  const workers = Math.max(1, Math.min(env.webConcurrency, os.cpus().length));

  // Single-process mode (dev default, or WEB_CONCURRENCY=1).
  if (workers === 1) {
    await startHttpServer();
    await ensureUserAuthIndexes().catch((err) => {
      console.error("[auth] index reconciliation failed:", err);
    });
    await ensureCouponIndexes().catch((err) => {
      console.error("[coupon] index setup failed:", err);
    });
    await ensureOfferIndexes().catch((err) => {
      console.error("[offer] index setup failed:", err);
    });
    await ensureInstagramPostIndexes().catch((err) => {
      console.error("[instagram-post] index setup failed:", err);
    });
    await ensureYouTubeVideoIndexes().catch((err) => {
      console.error("[youtube-video] index setup failed:", err);
    });
    await ensurePopupIndexes().catch((err) => {
      console.error("[popup] index setup failed:", err);
    });
    await ensureInteractionIndexes().catch((err) => {
      console.error("[interaction] index setup failed:", err);
    });
    await ensureCampaignIndexes().catch((err) => {
      console.error("[campaign] index setup failed:", err);
    });
    await backfillStructuredAddresses().catch((err) => {
      console.error("[address] structured-field backfill failed:", err);
    });
    startBackgroundJobs();
    console.log(`Environment: ${env.nodeEnv}`);
    return;
  }

  // Clustered mode. The primary owns the background jobs and forks the HTTP
  // workers; the OS load-balances incoming connections across them.
  if (cluster.isPrimary) {
    console.log(`Primary ${process.pid} starting ${workers} workers (env: ${env.nodeEnv})`);
    await connectDatabase();
    await ensureUserAuthIndexes().catch((err) => {
      console.error("[auth] index reconciliation failed:", err);
    });
    await ensureCouponIndexes().catch((err) => {
      console.error("[coupon] index setup failed:", err);
    });
    await ensureOfferIndexes().catch((err) => {
      console.error("[offer] index setup failed:", err);
    });
    await ensureInstagramPostIndexes().catch((err) => {
      console.error("[instagram-post] index setup failed:", err);
    });
    await ensureYouTubeVideoIndexes().catch((err) => {
      console.error("[youtube-video] index setup failed:", err);
    });
    await ensurePopupIndexes().catch((err) => {
      console.error("[popup] index setup failed:", err);
    });
    await ensureInteractionIndexes().catch((err) => {
      console.error("[interaction] index setup failed:", err);
    });
    await ensureCampaignIndexes().catch((err) => {
      console.error("[campaign] index setup failed:", err);
    });
    await backfillStructuredAddresses().catch((err) => {
      console.error("[address] structured-field backfill failed:", err);
    });
    startBackgroundJobs();
    for (let i = 0; i < workers; i++) cluster.fork();
    cluster.on("exit", (worker, code) => {
      console.error(`Worker ${worker.process.pid} died (code ${code}) — respawning`);
      cluster.fork();
    });
    return;
  }

  await startHttpServer();
}

bootstrap().catch((err) => {
  console.error("Fatal: failed to start —", err instanceof Error ? err.message : err);
  process.exit(1);
});
