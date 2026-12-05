import "express-async-errors";
import { aiRouter } from "./routes/ai.js";
import { aiAssistRouter } from "./routes/aiAssist.js";
import { AISettings } from "./services/aiSettings.js";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import { config } from "./config.js";
import { authRouter } from "./routes/auth.js";
import { channelsRouter } from "./routes/channels.js";
import { calendarRouter } from "./routes/calendar.js";
import { remindersRouter } from "./routes/reminders.js";
import { usersRouter } from "./routes/users.js";
import { dmsRouter } from "./routes/dms.js";
import { activityRouter } from "./routes/activity.js";
import { uploadsRouter, filesRouter } from "./routes/uploads.js";
import { emojisRouter } from "./routes/emojis.js";
import { searchRouter } from "./routes/search.js";
import { scheduledRouter } from "./routes/scheduled.js";
import { adminRouter } from "./routes/admin.js";
import { savedRouter } from "./routes/saved.js";
import { webhooksRouter } from "./routes/webhooks.js";
import { openApiDocument } from "./openapi.js";
import { desktopDownloadsRouter, desktopUpdatesRouter } from "./desktopUpdates.js";
import { workspaceRouter } from "./routes/workspace.js";
import { httpMetricsMiddleware } from "./metrics.js";
import { azureDevOpsRouter } from "./routes/azureDevOps.js";
import { allureRouter } from "./routes/allure.js";
import { jenkinsRouter } from "./routes/jenkins.js";
import { mentionWebhooksRouter } from "./routes/mentionWebhooks.js";
import { groupsRouter } from "./routes/groups.js";
import { mcpRouter } from "./routes/mcp.js";
import { honorsRouter } from "./routes/honors.js";

export function createApp() {
  const app = express();

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: "same-site" },
    })
  );
  app.use(cors({
    origin: (origin, callback) => callback(null, !origin || origin === "null" || origin === config.clientOrigin),
    credentials: true,
  }));
  app.use(express.json({ limit: "50kb" }));
  app.use(httpMetricsMiddleware);

  app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
  app.get("/api/config", async (_req, res) => {
    const settings = await AISettings.findById("ai").lean();
    res.json({ threadSummaries: !!settings?.enabled, rephraseEnabled: !!settings?.rephraseEnabled });
  });
  app.get("/api/openapi.json", (_req, res) => res.json(openApiDocument()));
  app.use("/mcp", mcpRouter);
  app.use("/api/desktop-downloads", desktopDownloadsRouter(config.desktopUpdateDir));
  app.use("/api/desktop-updates", desktopUpdatesRouter(config.desktopUpdateDir));
  app.use("/api/auth", authRouter);
  app.use("/api/channels", channelsRouter);
  app.use("/api/users", usersRouter);
  app.use("/api/calendar", calendarRouter);
  app.use("/api/reminders", remindersRouter);
  app.use("/api/honors", honorsRouter);
  app.use("/api/groups", groupsRouter);
  app.use("/api/workspace", workspaceRouter);
  app.use("/api/dms", dmsRouter);
  app.use("/api/activity", activityRouter);
  app.use("/api/uploads", uploadsRouter);
  app.use("/api/files", filesRouter);
  app.use("/api/emojis", emojisRouter);
  app.use("/api/search", searchRouter);
  app.use("/api/scheduled", scheduledRouter);
  app.use("/api/admin", adminRouter);
  app.use("/api/saved", savedRouter);
  app.use("/api/webhooks", webhooksRouter);
  app.use("/api/mention-webhook", mentionWebhooksRouter);
  app.use("/api/integrations/azure-devops", azureDevOpsRouter);
  app.use("/api/integrations/allure", allureRouter);
  app.use("/api/integrations/jenkins", jenkinsRouter);
  app.use("/api/integrations/ai", aiRouter);
  app.use("/api/ai", aiAssistRouter);

  // Keep the process alive and return a consistent JSON payload on crashes.
  app.use((err, _req, res, _next) => {
    console.error(err);
    const status = Number(err?.status) || 500;
    res.status(status).json({ error: status === 500 ? "Internal server error" : err.message });
  });

  return app;
}
