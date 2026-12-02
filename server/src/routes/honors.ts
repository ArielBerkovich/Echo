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
function medalArtwork({ color = "#c69238", metalColor = "#d4a760", structure = "round", emblem = "outline-compass-rose", imageData = "", emblemSize = 100, preview = false } = {}) {
  const icon = emblem === "__EMBLEM__" ? emblem : honorsOutlines[emblem];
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
  const scale = (imageData ? photoRadius / 13 : halfWidth / 21.5);
  const fittedArtwork = `<g transform="translate(56 ${centerY}) scale(${scale}) scale(${preview ? "__SIZE__" : emblemSize / 100}) translate(-56 -87)">${inset}</g>`;
  const ribbon = "M31 9H81L73 37 56 54 39 37Z";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 112 142">
    <metadata>echo-medal-v17</metadata>
    <defs>
      <linearGradient id="silk" x2="1" y2=".2"><stop stop-color="#fff" stop-opacity=".25"/><stop offset=".47" stop-color="#000" stop-opacity=".38"/><stop offset=".52" stop-color="#fff" stop-opacity=".2"/><stop offset="1" stop-color="#000" stop-opacity=".38"/></linearGradient>
      <linearGradient id="metal-light" x1=".15" x2=".86" y2="1"><stop stop-color="#fff" stop-opacity=".62"/><stop offset=".23" stop-color="#fff" stop-opacity="0"/><stop offset=".44" stop-color="#000" stop-opacity=".37"/><stop offset=".65" stop-color="#fff" stop-opacity=".48"/><stop offset=".84" stop-color="#000" stop-opacity=".29"/><stop offset="1" stop-color="#fff" stop-opacity=".24"/></linearGradient>
      <radialGradient id="enamel" cx=".35" cy=".26" r=".8"><stop stop-color="#08101a" stop-opacity=".45"/><stop offset="1" stop-color="#08101a" stop-opacity=".9"/></radialGradient>
      <pattern id="weave" width="2" height="2" patternUnits="userSpaceOnUse"><path d="M0 1h2" stroke="#fff" stroke-opacity=".2" stroke-width=".4"/></pattern>
      <clipPath id="emblem-face">${shapePath(structure, 30)}</clipPath>
    </defs>
    <path d="${ribbon}" fill="${color}" stroke="#33252a"/>
    <path d="${ribbon}" fill="url(#weave)"/>
    <path d="${ribbon}" fill="url(#silk)"/>
    <path d="M38 11l6 25 12 12 12-12 6-25M43 11l5 23 8 8 8-8 5-23" fill="none" stroke="#ffe8ad" stroke-width="1" opacity=".72"/>
    <rect x="28" y="7" width="56" height="6" rx="2" fill="${metalColor}" stroke="#403631"/>
    <rect x="28" y="7" width="56" height="6" rx="2" fill="url(#metal-light)"/>
    <path d="M32 8.5h48" stroke="#fff0c5" opacity=".65"/>
    <ellipse cx="56" cy="49" rx="6" ry="8" fill="#362a20" stroke="${metalColor}" stroke-width="3.5"/>
    <g transform="translate(0 2)" fill="#34241a" stroke="#49311e" stroke-width="2">${shapePath(structure, 40)}</g>
    <g fill="${metalColor}" stroke="#342a23" stroke-width="1.2">${shapePath(structure, 40)}</g>
    <g fill="url(#metal-light)">${shapePath(structure, 40)}</g>
    <g fill="none" stroke="#fff" stroke-opacity=".64" stroke-width=".85">${shapePath(structure, 38)}</g>
    <g fill="none" stroke="#231e1a" stroke-opacity=".7" stroke-width="1" stroke-dasharray=".7 1.65">${shapePath(structure, 35.7)}</g>
    <g fill="${metalColor}" stroke="#342a23" stroke-width="2">${shapePath(structure, 32)}</g>
    <g fill="url(#enamel)" stroke="${metalColor}" stroke-width=".8">${shapePath(structure, 31.5)}</g>
    <g clip-path="url(#emblem-face)">${fittedArtwork}</g>
  </svg>`;
}

const medalPreviews = Object.fromEntries(structureKeys.map((structure) => [
  structure,
  {
    emblem: medalArtwork({ structure, color: "__COLOR__", metalColor: "__METAL__", emblem: "__EMBLEM__", preview: true }),
    photo: medalArtwork({ structure, color: "__COLOR__", metalColor: "__METAL__", imageData: "__PHOTO__", preview: true }),
  },
]));

function withCurrentArtwork(medal) {
  if (!medal.custom || !/<metadata>echo-medal-v(?:[1-9]|1[0-6])<\/metadata>/.test(medal.artwork) ||
      !Object.hasOwn(honorsOutlines, medal.emblem) || !structureKeys.includes(medal.structure) ||
      !/^#[0-9a-f]{6}$/i.test(medal.color)) return medal;
  const imageData = medal.artwork.match(/<image href="(data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+=*)"/)?.[1] || "";
  if (!imageData && medal.artwork.includes("<image")) return medal;
  return { ...medal, artwork: medalArtwork({ ...medal, metalColor: /^#[0-9a-f]{6}$/i.test(medal.metalColor) ? medal.metalColor : undefined, imageData }) };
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
  res.json({ emblems: canAward ? honorsOutlines : undefined, medalPreviews: canAward ? medalPreviews : undefined, medals: (await MedalDefinition.find({ enabled: true, custom: true }).sort({ name: 1 }).lean()).map(withCurrentArtwork), canAward });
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
  const metalColor = String(req.body?.metalColor ?? "#d4a760");
  if (!/^#[0-9a-f]{6}$/i.test(metalColor)) return res.status(400).json({ error: "medal metal color must be a six digit hex color" });
  if (!name || name.length > 80) return res.status(400).json({ error: "medal name is required (80 characters maximum)" });
  if (description.length > 300) return res.status(400).json({ error: "medal description must be 300 characters or fewer" });
  if (!structureKeys.includes(structure) || !Object.hasOwn(honorsOutlines, emblem)) return res.status(400).json({ error: "choose an available medal shape and emblem" });
  if (!/^#[0-9a-f]{6}$/i.test(color)) return res.status(400).json({ error: "medal color must be a six digit hex color" });
  if (imageData && (!/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(imageData) || imageData.length > 30000)) return res.status(400).json({ error: "medal image must be a PNG, JPEG, or WebP image under 22 KB" });
  const medal = await MedalDefinition.create({ _id: `custom-${randomUUID()}`, name, description, artwork: medalArtwork({ color, metalColor, structure, emblem, imageData, emblemSize }), color, metalColor, structure, emblem, emblemSize, enabled: true, custom: true, createdBy: req.user._id });
  res.status(201).json({ medal });
});
honorsRouter.get("/notifications", async (req, res) => {
  const awards = await MedalAward.find({
    recipient: req.user._id, revokedAt: null, notificationPending: true,
  }).sort({ awardedAt: -1 }).limit(25).populate("awardedBy", "displayName").lean();
  const definitions = await MedalDefinition.find({ _id: { $in: awards.map((award) => award.medalDefinitionId) } }).lean();
  const medals = new Map(definitions.map((medal) => [medal._id, withCurrentArtwork(medal)]));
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
  const byId = new Map(definitions.map((medal) => [medal._id, withCurrentArtwork(medal)]));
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
  const payload = { award: { ...award.toObject(), medal: withCurrentArtwork(medal.toObject()), awardedBy: { id: String(req.user._id), displayName: req.user.displayName } } };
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
