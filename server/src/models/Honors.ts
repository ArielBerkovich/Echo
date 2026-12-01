import mongoose from "mongoose";

const medalDefinitionSchema = new mongoose.Schema({
  _id: { type: String, required: true }, name: { type: String, required: true },
  description: { type: String, default: "" }, artwork: { type: String, required: true }, enabled: { type: Boolean, default: true },
  custom: { type: Boolean, default: false }, createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  emblemSize: { type: Number, default: 100, min: 75, max: 200 },
  family: { type: String, enum: ["organization", "maritime", "software"], default: "organization" },
  structure: { type: String, enum: ["round", "oval", "shield", "star", "rosette", "compass", "hexagon", "diamond"], default: "round" },
  emblem: { type: String, default: "spark" }, color: { type: String, default: "#c69238" },
}, { timestamps: true });
const medalAwardSchema = new mongoose.Schema({
  medalDefinitionId: { type: String, required: true, index: true },
  recipient: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  awardedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  recognitionMessage: { type: String, default: "", maxlength: 1500 }, awardedAt: { type: Date, default: Date.now },
  announcementMessageId: { type: mongoose.Schema.Types.ObjectId, ref: "Message", default: null },
  notificationPending: { type: Boolean, default: false },
  revokedAt: { type: Date, default: null }, revokedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
}, { timestamps: true });
const honorsAuditSchema = new mongoose.Schema({ actor: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true }, action: { type: String, required: true }, target: { type: String, default: "" }, details: { type: mongoose.Schema.Types.Mixed, default: {} }, createdAt: { type: Date, default: Date.now } });
export const MedalDefinition = mongoose.model("MedalDefinition", medalDefinitionSchema);
export const MedalAward = mongoose.model("MedalAward", medalAwardSchema);
export const HonorsAudit = mongoose.model("HonorsAudit", honorsAuditSchema);
