import { honorsOutlines } from "../lib/honorsOutlines.js";
import { Router } from "express";
import { randomUUID } from "node:crypto";
import { requireAuth } from "../middleware/requireAuth.js";
import { User } from "../models/User.js";
import { WorkspaceSettings } from "../models/WorkspaceSettings.js";
import { HonorsAudit, MedalAward, MedalDefinition } from "../models/Honors.js";
import { emitAll, emitToUser } from "../realtime.js";
import { isValidObjectId } from "../lib/objectId.js";

export const honorsRouter = Router();
honorsRouter.use(requireAuth);
const structureKeys = ["round", "oval", "shield", "star", "rosette", "compass", "hexagon", "diamond", "octagon", "sunburst", "triangle", "square", "plaque"];
function polygonPath(points: number, outerRadius: number, innerRadius = outerRadius, rotation = -Math.PI / 2) {
  return Array.from({ length: points }, (_, i) => {
    const radius = points > 8 && i % 2 ? innerRadius : outerRadius;
    const angle = rotation + i * Math.PI * 2 / points;
    const x = (56 + Math.cos(angle) * radius).toFixed(2);
    const y = (87 + Math.sin(angle) * radius).toFixed(2);
    return `${i ? "L" : "M"}${x} ${y}`;
  }).join(" ") + " Z";
}
function shapePath(structure: string, radius: number) {
  if (structure === "round") return `<circle cx="56" cy="87" r="${radius}"/>`;
  if (structure === "oval") return `<ellipse cx="56" cy="87" rx="${radius * .78}" ry="${radius}"/>`;
  if (structure === "shield") return `<path d="M56 ${87-radius}  ${56+radius*.84} ${87-radius*.66} ${56+radius*.7} ${87+radius*.2} 56 ${87+radius} ${56-radius*.7} ${87+radius*.2} ${56-radius*.84} ${87-radius*.66}Z"/>`;
  if (structure === "diamond") return `<path d="M56 ${87-radius} ${56+radius*.8} 87 56 ${87+radius} ${56-radius*.8} 87Z"/>`;
  if (structure === "plaque") return `<path d="M${56-radius*.5} ${87-radius}h${radius}l${radius*.5} ${radius*.5}v${radius}l-${radius*.5} ${radius*.5}h-${radius}l-${radius*.5} -${radius*.5}v-${radius}z"/>`;
  const points = ({ hexagon: 6, octagon: 8, triangle: 3, square: 4, star: 10, compass: 16, sunburst: 32, rosette: 24 } as Record<string, number>)[structure] || 24;
  const inner = structure === "star" ? radius * .58 : structure === "compass" ? radius * .68 : structure === "sunburst" ? radius * .92 : structure === "rosette" ? radius * .88 : radius;
  return `<path d="${polygonPath(points, radius, inner)}"/>`;
}
function medalArtwork({ color = "#c69238", structure = "round", emblem = "outline-compass-rose", imageData = "", emblemSize = 100 } = {}) {
  const icon = honorsOutlines[emblem];
  const inset = imageData
    ? `<defs><clipPath id="portrait"><circle cx="56" cy="87" r="13"/></clipPath></defs><image href="${imageData}" x="43" y="74" width="26" height="26" preserveAspectRatio="xMidYMid slice" clip-path="url(#portrait)"/>`
    : `<g transform="translate(35 66) scale(1.75)">${icon}</g>`;
  // Half-width of the usable square or radius of the circular photo inset.
  const faceSpace = {
    triangle: [10, 12, 87], diamond: [11, 16, 87], star: [13, 15, 87],
    compass: [13, 17, 87], square: [13, 18, 87], shield: [15, 18, 85],
    oval: [16, 21, 87], hexagon: [15, 23, 87], octagon: [17, 24, 87],
    plaque: [18, 22, 87], rosette: [16, 23, 87], sunburst: [17, 24, 87],
  };
  const [halfWidth, photoRadius, centerY] = faceSpace[structure] ?? [19, 26, 87];
  const scale = (imageData ? photoRadius / 13 : halfWidth / 21.5) * emblemSize / 100;
  const fittedArtwork = `<g transform="translate(56 ${centerY}) scale(${scale}) translate(-56 -87)">${inset}</g>`;
  const shape = shapePath(structure, 39);
  const inner = shapePath(structure, 34);
  const face = shapePath(structure, 29);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 112 142"><metadata>echo-medal-v9</metadata><defs><linearGradient id="ribbon" x1="0" x2="1" y2=".2"><stop stop-color="#291f20"/><stop offset=".2" stop-color="${color}"/><stop offset=".5" stop-color="#fff0cb"/><stop offset=".77" stop-color="${color}"/><stop offset="1" stop-color="#382726"/></linearGradient><linearGradient id="metal" x1=".1" y1="0" x2=".9" y2="1"><stop stop-color="#fff6d6"/><stop offset=".2" stop-color="#e7c778"/><stop offset=".42" stop-color="#98703a"/><stop offset=".62" stop-color="#f2d995"/><stop offset=".82" stop-color="#8b612d"/><stop offset="1" stop-color="#f5df9e"/></linearGradient><radialGradient id="enamel" cx=".35" cy=".25"><stop stop-color="#fff8e5"/><stop offset=".25" stop-color="${color}"/><stop offset="1" stop-color="#352b25"/></radialGradient><pattern id="weave" width="4" height="4" patternUnits="userSpaceOnUse"><path d="M0 0v4M2 0v4" stroke="#fff" stroke-opacity=".12"/></pattern><filter id="shadow" x="-40%" y="-20%" width="180%" height="180%"><feGaussianBlur in="SourceAlpha" stdDeviation="2.2"/><feOffset dy="2"/><feComponentTransfer><feFuncA type="linear" slope=".45"/></feComponentTransfer><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs><g filter="url(#shadow)"><path d="M31 3h21l4 61-12-8-12 8zM60 3h21l-1 61-12-8-12 8z" fill="url(#ribbon)" stroke="#755b35" stroke-width="1.5"/><path d="M37 4h4v54l-4 3zM70 4h4v54l-4-3z" fill="#fff1c2" opacity=".48"/><path d="M31 3h21l4 61-12-8-12 8zM60 3h21l-1 61-12-8-12 8z" fill="url(#weave)"/><path d="M43 57 56 68 69 57" fill="none" stroke="url(#metal)" stroke-width="4"/><circle cx="56" cy="42" r="12" fill="#71552e" stroke="url(#metal)" stroke-width="4"/><circle cx="56" cy="42" r="6" fill="none" stroke="#f7e4ad" stroke-width="1.5"/><g fill="#352719" stroke="#d6b56f" stroke-width="1.5">${shape}</g><g fill="url(#metal)" stroke="#fff0bf" stroke-width="1.2">${inner}</g><g fill="url(#enamel)" stroke="#f6dfa0" stroke-width="2.2">${face}</g><clipPath id="emblem-face">${shapePath(structure, 28)}</clipPath><g clip-path="url(#emblem-face)">${fittedArtwork}</g></g></svg>`;
}

async function medalGiverIds() {
  const settings = await WorkspaceSettings.findById("workspace").select("honorsMedalGivers honorsCeo").lean();
  const configured = settings?.honorsMedalGivers || [];
  const ids = configured.length ? configured : (settings?.honorsCeo ? [settings.honorsCeo] : []);
  return [...new Set(ids.map(String))];
}
async function canAwardMedals(userId: unknown) { return (await medalGiverIds()).includes(String(userId)); }
function isAdmin(user) { return !!user.isAdmin; }
honorsRouter.get("/", async (req, res) => {
  const canAward = await canAwardMedals(req.user._id);
  res.json({ emblems: canAward ? honorsOutlines : undefined, medals: await MedalDefinition.find({ enabled: true, custom: true }).sort({ name: 1 }).lean(), canAward });
});
honorsRouter.get("/recipients", async (_req, res) => {
  const recipientIds = await MedalAward.distinct("recipient", { revokedAt: null });
  res.json({ recipientIds });
});

honorsRouter.post("/medals", async (req, res) => {
  if (!(await canAwardMedals(req.user._id))) return res.sendStatus(403);
  const name = String(req.body?.name || "").trim();
  const description = String(req.body?.description || "").trim();
  const imageData = String(req.body?.imageData || "");
  const structure = String(req.body?.structure || "round");
  const emblem = String(req.body?.emblem || "outline-compass-rose");
  const emblemSize = req.body?.emblemSize ?? 100;
  if (!Number.isInteger(emblemSize) || emblemSize < 75 || emblemSize > 200) {
    return res.status(400).json({ error: "Emblem size must be between 75% and 200%." });
  }
  const color = String(req.body?.color || "#c69238");
  if (!name || name.length > 80) return res.status(400).json({ error: "medal name is required (80 characters maximum)" });
  if (description.length > 300) return res.status(400).json({ error: "medal description must be 300 characters or fewer" });
  if (!structureKeys.includes(structure) || !Object.hasOwn(honorsOutlines, emblem)) return res.status(400).json({ error: "choose an available medal shape and emblem" });
  if (!/^#[0-9a-f]{6}$/i.test(color)) return res.status(400).json({ error: "medal color must be a six digit hex color" });
  if (imageData && (!/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(imageData) || imageData.length > 30000)) return res.status(400).json({ error: "medal image must be a PNG, JPEG, or WebP image under 22 KB" });
  const medal = await MedalDefinition.create({ _id: `custom-${randomUUID()}`, name, description, artwork: medalArtwork({ color, structure, emblem, imageData, emblemSize }), color, structure, emblem, emblemSize, enabled: true, custom: true, createdBy: req.user._id });
  res.status(201).json({ medal });
});
honorsRouter.get("/notifications", async (req, res) => {
  const awards = await MedalAward.find({
    recipient: req.user._id, revokedAt: null, notificationPending: true,
  }).sort({ awardedAt: -1 }).limit(25).populate("awardedBy", "displayName").lean();
  const definitions = await MedalDefinition.find({ _id: { $in: awards.map((award) => award.medalDefinitionId) } }).lean();
  const medals = new Map(definitions.map((medal) => [medal._id, medal]));
  res.json({ awards: awards.map((award) => ({ ...award, medal: medals.get(award.medalDefinitionId) })).filter((award) => award.medal) });
});

honorsRouter.patch("/notifications/:id", async (req, res) => {
  if (!isValidObjectId(req.params.id)) return res.sendStatus(400);
  const result = await MedalAward.updateOne(
    { _id: req.params.id, recipient: req.user._id, notificationPending: true },
    { $set: { notificationPending: false } },
  );
  if (result.modifiedCount) emitToUser(String(req.user._id), "honors:notification-seen", {});
  res.json({ ok: true });
});

honorsRouter.get("/users/:id", async (req, res) => {
  if (!isValidObjectId(req.params.id)) return res.status(400).json({ error: "valid user id is required" });
  const awards = await MedalAward.find({ recipient: req.params.id, revokedAt: null }).populate("awardedBy", "displayName username").sort({ awardedAt: -1 }).lean();
  const definitions = await MedalDefinition.find({ _id: { $in: awards.map((award) => award.medalDefinitionId) } }).lean();
  const byId = new Map(definitions.map((medal) => [medal._id, medal]));
  res.json({ awards: awards.map((award) => ({ ...award, medal: byId.get(award.medalDefinitionId) })) });
});
honorsRouter.get("/admin/config", async (req, res) => {
  if (!isAdmin(req.user)) return res.sendStatus(403);
  const ids = await medalGiverIds();
  const users = await User.find({ _id: { $in: ids } }).select("_id displayName username").lean();
  const byId = new Map(users.map((user) => [String(user._id), { ...user, _id: String(user._id) }]));
  res.json({ medalGivers: ids.map((id) => byId.get(id)).filter(Boolean) });
});
honorsRouter.put("/admin/config", async (req, res) => {
  if (!isAdmin(req.user)) return res.sendStatus(403);
  const requestedIds = req.body?.medalGiverIds;
  if (!Array.isArray(requestedIds) || requestedIds.some((id) => typeof id !== "string" || !isValidObjectId(id))) return res.status(400).json({ error: "medalGiverIds must be an array of valid user ids" });
  const ids = [...new Set(requestedIds.map((id) => id.toLowerCase()))];
  const users = await User.find({ _id: { $in: ids } }).select("_id displayName username").lean();
  if (users.length !== ids.length || users.some((user) => user.username === "system")) return res.status(404).json({ error: "one or more users were not found" });
  const previousIds = await medalGiverIds();
  const previousSorted = [...previousIds].sort();
  const nextSorted = [...ids].sort();
  await WorkspaceSettings.findByIdAndUpdate("workspace", { $set: { honorsMedalGivers: ids }, $unset: { honorsCeo: 1 } }, { upsert: true });
  if (JSON.stringify(previousSorted) !== JSON.stringify(nextSorted)) await HonorsAudit.create({ actor: req.user._id, action: "medal_givers_changed", target: "", details: { previous: previousIds, medalGiverIds: ids } });
  const byId = new Map(users.map((user) => [String(user._id), { ...user, _id: String(user._id) }]));
  res.json({ medalGivers: ids.map((id) => byId.get(id)).filter(Boolean) });
});
honorsRouter.post("/users/:id/awards", async (req, res) => {
  if (!isValidObjectId(req.params.id)) return res.status(400).json({ error: "valid user id is required" });
  if (req.user._id.equals(req.params.id)) return res.status(403).json({ error: "medal givers cannot award themselves" });
  if (!(await canAwardMedals(req.user._id))) return res.sendStatus(403);
  const medal = await MedalDefinition.findOne({ _id: req.body?.medalId, enabled: true, custom: true });
  if (!medal) return res.status(400).json({ error: "select an available medal" });
  const message = String(req.body?.recognitionMessage || "").trim();
  if (message.length > 1500) return res.status(400).json({ error: "recognition message must be 1500 characters or fewer" });
  const recipient = await User.findById(req.params.id);
  if (!recipient || recipient.username === "system") return res.status(404).json({ error: "user not found" });
  const award = await MedalAward.create({ medalDefinitionId: medal._id, recipient: recipient._id, awardedBy: req.user._id, recognitionMessage: message, notificationPending: true });
  await HonorsAudit.create({ actor: req.user._id, action: "medal_awarded", target: String(award._id), details: { recipient: String(recipient._id), medalId: medal._id } });
  const payload = { award: { ...award.toObject(), medal: medal.toObject(), awardedBy: { id: String(req.user._id), displayName: req.user.displayName } } };
  emitToUser(String(recipient._id), "honors:award", payload);
  emitAll("honors:recipients-changed", {});
  res.status(201).json(payload);
});
honorsRouter.delete("/awards/:id", async (req, res) => {
  if (!isValidObjectId(req.params.id)) return res.status(400).json({ error: "valid award id is required" });
  if (!isAdmin(req.user) && !(await canAwardMedals(req.user._id))) return res.sendStatus(403);
  const award = await MedalAward.findOneAndUpdate(
    { _id: req.params.id, revokedAt: null },
    { $set: { revokedAt: new Date(), revokedBy: req.user._id, notificationPending: false } },
    { new: true },
  );
  if (!award && !(await MedalAward.exists({ _id: req.params.id }))) return res.sendStatus(404);
  if (award) {
    await HonorsAudit.create({ actor: req.user._id, action: "medal_revoked", target: String(award._id), details: { recipient: String(award.recipient), medalId: award.medalDefinitionId } });
    emitToUser(String(award.recipient), "honors:revoked", { awardId: String(award._id) });
    emitAll("honors:recipients-changed", {});
  }
  res.json({ ok: true });
});
