import { honorsOutlines } from "../lib/honorsOutlines.js";
import { honorsEngravings } from "../lib/honorsEngravings.js";
import { honorsObjects } from "../lib/honorsObjects.js";
import { honorsIllustrations } from "../lib/honorsIllustrations.js";
import { honorsEmblems as lineEmblems } from "../lib/honorsEmblems.js";
import { Router } from "express";
import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import { requireAuth } from "../middleware/requireAuth.js";
import { User } from "../models/User.js";
import { WorkspaceSettings } from "../models/WorkspaceSettings.js";
import { HonorsAudit, MedalAward, MedalDefinition } from "../models/Honors.js";
import { emitAll, emitToUser } from "../realtime.js";
import { isValidObjectId } from "../lib/objectId.js";

export const honorsRouter = Router();
honorsRouter.use(requireAuth);
const honorsEmblems = { ...honorsOutlines, ...honorsEngravings, ...honorsObjects, ...honorsIllustrations, ...lineEmblems };
const structureKeys = ["round", "oval", "shield", "star", "rosette", "compass", "hexagon", "diamond", "octagon", "sunburst", "triangle", "square", "plaque"];
const emblemMarkup: Record<string, string> = {
  laurel: `<path d="M56 100c-12-9-16-24-5-37m5 37c12-9 16-24 5-37M48 89l-9-4m13-4-10-5m8-7-8-5m24 25 9-4m-13-4 10-5m-8-7 8-5"/>`,
  team: `<circle cx="56" cy="74" r="5"/><circle cx="45" cy="81" r="4"/><circle cx="67" cy="81" r="4"/><path d="M47 99v-4a9 9 0 0 1 18 0v4zm-9 0v-3a7 7 0 0 1 6-7m28 10v-3a7 7 0 0 0-6-7"/>`,
  building: `<path d="M39 99V75l17-12 17 12v24zm7-1V81h20v17M49 76h2m10 0h2m-14 12h3m8 0h3"/>`,
  flag: `<path d="M43 101V63m1 2h25l-6 9 6 9H44"/>`,
  anchor: `<circle cx="56" cy="66" r="5"/><path d="M56 71v27m-9-28h18m-31 9c2 13 11 21 22 21s20-8 22-21l-10 7m-24-7-10-7"/>`,
  ship: `<path d="m37 87 9-19h20l9 19zm-4 4h46l-7 10H42zm23-24V58m0 0 11 8H56"/>`,
  wave: `<path d="M36 75c7-8 14-8 21 0s14 8 21 0M36 87c7-8 14-8 21 0s14 8 21 0M36 99c7-8 14-8 21 0s14 8 21 0"/>`,
  compass: `<circle cx="56" cy="82" r="21"/><path d="m64 73-5 14-12 6 5-14zm-8-20v5m0 48v5m-27-29h5m44 0h5"/>`,
  code: `<path d="m49 72-12 12 12 12m14-24 12 12-12 12m-5-29-5 34"/>`,
  nodes: `<circle cx="43" cy="73" r="5"/><circle cx="68" cy="73" r="5"/><circle cx="56" cy="96" r="5"/><path d="m47 77 6 14m11-14-6 14m-10-18h14"/>`,
  terminal: `<rect x="37" y="67" width="38" height="32" rx="4"/><path d="m45 77 6 5-6 5m11 1h10"/>`,
  gear: `<circle cx="56" cy="84" r="8"/><path d="M56 62v7m0 30v7m22-22h-7m-30 0h-7m37-15-5 5m-21 21-5 5m31 0-5-5m-21-21-5-5"/>`,
  bulb: `<path d="M46 82a10 10 0 1 1 20 0c0 6-5 8-5 14h-10c0-6-5-8-5-14zm5 19h10m-8 5h6m-3-49v-5m-17 12-4-4m34 4 4-4"/>`,
  bridge: `<path d="M37 99h38M42 96V80m28 16V80M36 80c7 10 33 10 40 0M44 80V70h24v10M56 70V60"/>`,
  spark: `<path d="m56 62 5 16 16 6-16 5-5 16-5-16-16-5 16-6zm18 29 2 6 6 2-6 2-2 6-2-6-6-2 6-2z"/>`,
  heart: `<path d="M56 101 39 85c-12-12 5-28 17-13 12-15 29 1 17 13z"/>`,
};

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
function medalArtwork({ color = "#c69238", structure = "round", emblem = "spark", imageData = "", emblemSize = 100 } = {}) {
  const icon = honorsEmblems[emblem] ? `<g transform="translate(35 66) scale(1.75)" stroke-width="1.5">${honorsEmblems[emblem]}</g>` : emblemMarkup[emblem] || emblemMarkup.spark;
  const inset = imageData
    ? `<defs><clipPath id="portrait"><circle cx="56" cy="87" r="13"/></clipPath></defs><image href="${imageData}" x="43" y="74" width="26" height="26" preserveAspectRatio="xMidYMid slice" clip-path="url(#portrait)"/>`
    : `<g fill="none" stroke="#fff2cb" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${icon}</g>`;
  // Half-width of the usable square or radius of the circular photo inset.
  const faceSpace = {
    triangle: [10, 12, 87], diamond: [11, 16, 87], star: [13, 15, 87],
    compass: [13, 17, 87], square: [13, 18, 87], shield: [15, 18, 85],
    oval: [16, 21, 87], hexagon: [15, 23, 87], octagon: [17, 24, 87],
    plaque: [18, 22, 87], rosette: [16, 23, 87], sunburst: [17, 24, 87],
  };
  const [halfWidth, photoRadius, centerY] = faceSpace[structure] ?? [19, 26, 87];
  const scale = (imageData ? photoRadius / 13 : halfWidth / (honorsEmblems[emblem] ? 21.5 : 30)) * emblemSize / 100;
  const legacyCenters = {"laurel":[57,81.5],"team":[55,84],"building":[56,81],"flag":[56,82],"anchor":[56,80.5],"ship":[56,79.5],"wave":[57,87],"compass":[56,82],"code":[56,84],"nodes":[55.5,84.5],"terminal":[56,83],"gear":[56,84],"bulb":[54,79],"bridge":[56,79.5],"spark":[58.5,84.5],"heart":[56,83.459]};
  const [sourceX, sourceY] = imageData || honorsEmblems[emblem] ? [56, 87] : (legacyCenters[emblem] ?? legacyCenters.spark);
  const fittedArtwork = `<g transform="translate(56 ${centerY}) scale(${scale}) translate(-${sourceX} -${sourceY})">${inset}</g>`;
  const shape = shapePath(structure, 39);
  const inner = shapePath(structure, 34);
  const face = shapePath(structure, 29);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 112 142"><metadata>echo-medal-v9</metadata><defs><linearGradient id="ribbon" x1="0" x2="1" y2=".2"><stop stop-color="#291f20"/><stop offset=".2" stop-color="${color}"/><stop offset=".5" stop-color="#fff0cb"/><stop offset=".77" stop-color="${color}"/><stop offset="1" stop-color="#382726"/></linearGradient><linearGradient id="metal" x1=".1" y1="0" x2=".9" y2="1"><stop stop-color="#fff6d6"/><stop offset=".2" stop-color="#e7c778"/><stop offset=".42" stop-color="#98703a"/><stop offset=".62" stop-color="#f2d995"/><stop offset=".82" stop-color="#8b612d"/><stop offset="1" stop-color="#f5df9e"/></linearGradient><radialGradient id="enamel" cx=".35" cy=".25"><stop stop-color="#fff8e5"/><stop offset=".25" stop-color="${color}"/><stop offset="1" stop-color="#352b25"/></radialGradient><pattern id="weave" width="4" height="4" patternUnits="userSpaceOnUse"><path d="M0 0v4M2 0v4" stroke="#fff" stroke-opacity=".12"/></pattern><filter id="shadow" x="-40%" y="-20%" width="180%" height="180%"><feGaussianBlur in="SourceAlpha" stdDeviation="2.2"/><feOffset dy="2"/><feComponentTransfer><feFuncA type="linear" slope=".45"/></feComponentTransfer><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs><g filter="url(#shadow)"><path d="M31 3h21l4 61-12-8-12 8zM60 3h21l-1 61-12-8-12 8z" fill="url(#ribbon)" stroke="#755b35" stroke-width="1.5"/><path d="M37 4h4v54l-4 3zM70 4h4v54l-4-3z" fill="#fff1c2" opacity=".48"/><path d="M31 3h21l4 61-12-8-12 8zM60 3h21l-1 61-12-8-12 8z" fill="url(#weave)"/><path d="M43 57 56 68 69 57" fill="none" stroke="url(#metal)" stroke-width="4"/><circle cx="56" cy="42" r="12" fill="#71552e" stroke="url(#metal)" stroke-width="4"/><circle cx="56" cy="42" r="6" fill="none" stroke="#f7e4ad" stroke-width="1.5"/><g fill="#352719" stroke="#d6b56f" stroke-width="1.5">${shape}</g><g fill="url(#metal)" stroke="#fff0bf" stroke-width="1.2">${inner}</g><g fill="url(#enamel)" stroke="#f6dfa0" stroke-width="2.2">${face}</g><clipPath id="emblem-face">${shapePath(structure, 28)}</clipPath><g clip-path="url(#emblem-face)">${fittedArtwork}</g></g></svg>`;
}

const entries = [
  ["honor", "CEO's Medal of Honor", "Extraordinary contribution to the organization.", "#bd8e3f", "rosette", "laurel"],
  ["excellence", "Medal of Excellence", "Exceptional professional achievement.", "#aeb8c4", "round", "spark"],
  ["innovation", "Medal of Innovation", "Outstanding creativity and innovation.", "#568fc4", "hexagon", "bulb"],
  ["leadership", "Medal of Leadership", "Exceptional leadership and inspiration.", "#c29b57", "shield", "flag"],
  ["dedication", "Medal of Dedication", "Extraordinary commitment.", "#9d5b55", "oval", "heart"],
  ["unity", "Medal of Unity", "Exceptional teamwork and collaboration.", "#4e927c", "rosette", "team"],
  ["valor", "Medal of Valor", "Exceptional contribution during challenging circumstances.", "#aa554d", "star", "anchor"],
  ["impact", "Medal of Impact", "Significant positive impact on the organization.", "#7861a2", "compass", "nodes"],
].map(([id, name, description, color, structure, emblem]) => ({ id, name, description, color, structure, emblem, family: "organization", artwork: medalArtwork({ color, structure, emblem }) }));

async function ensureDefinitions() {
  await Promise.all(entries.map((entry) => MedalDefinition.updateOne({ _id: entry.id }, { $set: { name: entry.name, description: entry.description, artwork: entry.artwork, color: entry.color, structure: entry.structure, emblem: entry.emblem, family: entry.family }, $setOnInsert: { enabled: true, custom: false } }, { upsert: false })));
  const oldCustom = await MedalDefinition.find({ custom: true, artwork: { $not: /echo-medal-v9/ } }).select("_id name artwork color structure emblem family").lean();
  await Promise.all(oldCustom.map((medal) => {
    const imageData = String(medal.artwork || "").match(/href="(data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+=*)" x="(?:35|43)"/)?.[1] || "";
    const title = String(medal.name || "").toLowerCase();
    const family = /ship|sail|sea|anchor|voyage|captain/.test(title) ? "maritime" : /code|software|tech|innovation|network/.test(title) ? "software" : "organization";
    const emblem = family === "maritime" ? "ship" : family === "software" ? "bulb" : /team|collab|unity/.test(title) ? "team" : "laurel";
    const config = /echo-medal-v[345678]/.test(medal.artwork)
      ? { color: medal.color, structure: medal.structure, emblem: medal.emblem, family: medal.family, imageData }
      : { color: "#9b4b4d", structure: "round", emblem, imageData, family };
    return MedalDefinition.updateOne({ _id: medal._id }, { $set: { ...config, artwork: medalArtwork(config) } });
  }));
}
async function ceoId() { const settings = await WorkspaceSettings.findById("workspace").select("honorsCeo").lean(); return String(settings?.honorsCeo || ""); }
function isAdmin(user) { return !!user.isAdmin; }
const familyEmblems: Record<string, string[]> = {
  organization: ["laurel", "team", "building", "flag", "bridge", "heart"],
  maritime: ["anchor", "ship", "wave", "compass", "bridge", "spark"],
  software: ["code", "nodes", "terminal", "gear", "bulb", "spark"],
};

honorsRouter.get("/", async (req, res) => {
  await ensureDefinitions();
  const designatedCeo = await ceoId();
  res.json({ emblems: designatedCeo === String(req.user._id) ? honorsOutlines : undefined, medals: await MedalDefinition.find({ enabled: true, custom: true }).sort({ name: 1 }).lean(), ceoId: designatedCeo || null });
});
honorsRouter.get("/recipients", async (_req, res) => {
  const recipientIds = await MedalAward.distinct("recipient", { revokedAt: null });
  res.json({ recipientIds });
});

honorsRouter.post("/medals", async (req, res) => {
  if ((await ceoId()) !== String(req.user._id)) return res.sendStatus(403);
  const name = String(req.body?.name || "").trim();
  const description = String(req.body?.description || "").trim();
  const imageData = String(req.body?.imageData || "");
  const family = String(req.body?.family || "organization");
  const structure = String(req.body?.structure || "round");
  const emblem = String(req.body?.emblem || "outline-compass-rose");
  const emblemSize = req.body?.emblemSize ?? 100;
  if (!Number.isInteger(emblemSize) || emblemSize < 75 || emblemSize > 200) {
    return res.status(400).json({ error: "Emblem size must be between 75% and 200%." });
  }
  const color = String(req.body?.color || "#c69238");
  if (!name || name.length > 80) return res.status(400).json({ error: "medal name is required (80 characters maximum)" });
  if (description.length > 300) return res.status(400).json({ error: "medal description must be 300 characters or fewer" });
  if (!Object.hasOwn(familyEmblems, family) || !structureKeys.includes(structure) || !Object.hasOwn(honorsOutlines, emblem)) return res.status(400).json({ error: "choose an available medal shape and emblem" });
  if (!/^#[0-9a-f]{6}$/i.test(color)) return res.status(400).json({ error: "medal color must be a six digit hex color" });
  if (imageData && (!/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(imageData) || imageData.length > 30000)) return res.status(400).json({ error: "medal image must be a PNG, JPEG, or WebP image under 22 KB" });
  const medal = await MedalDefinition.create({ _id: `custom-${randomUUID()}`, name, description, artwork: medalArtwork({ color, structure, emblem, imageData, emblemSize }), color, structure, emblem, emblemSize, family, enabled: true, custom: true, createdBy: req.user._id });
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
  await ensureDefinitions();
  const awards = await MedalAward.find({ recipient: req.params.id, revokedAt: null }).populate("awardedBy", "displayName username").sort({ awardedAt: -1 }).lean();
  const defs = await MedalDefinition.find({}).lean(); const byId = new Map(defs.map((d) => [d._id, d]));
  res.json({ awards: awards.map((award) => ({ ...award, medal: byId.get(award.medalDefinitionId) })) });
});
honorsRouter.get("/admin/config", async (req, res) => {
  if (!isAdmin(req.user)) return res.sendStatus(403);
  const config = await WorkspaceSettings.findById("workspace").populate("honorsCeo", "_id displayName username").lean();
  res.json({ ceo: config?.honorsCeo || null });
});
honorsRouter.put("/admin/config", async (req, res) => {
  if (!isAdmin(req.user)) return res.sendStatus(403);
  const id = req.body?.ceoId || null;
  if (id && !isValidObjectId(id)) return res.status(400).json({ error: "valid CEO user id is required" });
  const target = id ? await User.findById(id) : null;
  if (id && (!target || target.username === "system")) return res.status(404).json({ error: "user not found" });
  const previous = await WorkspaceSettings.findById("workspace").select("honorsCeo").lean();
  const config = await WorkspaceSettings.findByIdAndUpdate("workspace", { $set: { honorsCeo: target?._id || null } }, { new: true, upsert: true }).populate("honorsCeo", "_id displayName username");
  if (String(previous?.honorsCeo || "") !== String(target?._id || "")) await HonorsAudit.create({ actor: req.user._id, action: "ceo_changed", target: id || "", details: { previous: String(previous?.honorsCeo || ""), ceoId: id } });
  res.json({ ceo: config.honorsCeo || null });
});
honorsRouter.post("/users/:id/awards", async (req, res) => {
  if (!isValidObjectId(req.params.id)) return res.status(400).json({ error: "valid user id is required" });
  if (req.user._id.equals(req.params.id)) return res.status(403).json({ error: "the CEO cannot award themselves" });
  if ((await ceoId()) !== String(req.user._id)) return res.sendStatus(403);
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
  if (!isAdmin(req.user) && (await ceoId()) !== String(req.user._id)) return res.sendStatus(403);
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
