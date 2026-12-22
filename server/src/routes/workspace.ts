import { Router } from "express";
import { WorkspaceSettings } from "../models/WorkspaceSettings.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { requireAdmin } from "../middleware/requireAdmin.js";
import { setFileCategory, FILE_CATEGORY } from "../storage.js";
import { emitAll } from "../realtime.js";

export const workspaceRouter = Router();

async function getSettings() {
  return (await WorkspaceSettings.findById("workspace")) || WorkspaceSettings.create({ _id: "workspace" });
}

workspaceRouter.get("/", requireAuth, async (_req, res) => {
  const settings = await getSettings();
  res.json({ workspace: settings.toPublicJSON() });
});

workspaceRouter.patch("/", requireAuth, requireAdmin, async (req, res) => {
  const { name, logoKey, calendarNonWorkingDays, appChannelsEnabled } = req.body || {};
  const settings = await getSettings();

  if (name !== undefined) {
    if (typeof name !== "string") return res.status(400).json({ error: "organization name must be text" });
    const nextName = String(name).trim();
    if (nextName.length > 80) {
      return res.status(400).json({ error: "organization name must be at most 80 characters" });
    }
    settings.name = nextName;
  }
  if (calendarNonWorkingDays !== undefined) {
    if (!Array.isArray(calendarNonWorkingDays) || calendarNonWorkingDays.length > 7 ||
      calendarNonWorkingDays.some(day => !Number.isInteger(day) || day < 0 || day > 6)) {
      return res.status(400).json({ error: "invalid non-working days" });
    }
    settings.calendarNonWorkingDays = [...new Set(calendarNonWorkingDays)].sort((a, b) => a - b);
  }
  if (appChannelsEnabled !== undefined) {
    if (typeof appChannelsEnabled !== "boolean") return res.status(400).json({ error: "appChannelsEnabled must be a boolean" });
    settings.appChannelsEnabled = appChannelsEnabled;
  }
  if (logoKey !== undefined) {
    if (logoKey !== null && typeof logoKey !== "string") return res.status(400).json({ error: "invalid logo reference" });
    if (logoKey !== null && !/^[a-z0-9-]+\.[a-z0-9]+$/i.test(String(logoKey))) {
      return res.status(400).json({ error: "invalid logo reference" });
    }
    settings.logoKey = logoKey;
    if (logoKey) await setFileCategory(logoKey, FILE_CATEGORY.BRAND);
  }

  await settings.save();
  const workspace = settings.toPublicJSON();
  emitAll("workspace:update", { workspace });
  res.json({ workspace });
});
