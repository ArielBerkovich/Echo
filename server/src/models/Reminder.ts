import mongoose from "mongoose";

const reminderSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  message: { type: mongoose.Schema.Types.ObjectId, ref: "Message", required: true },
  dueAt: { type: Date, required: true },
  notificationClaimId: { type: String, default: null },
  notifiedAt: { type: Date, default: null },
}, { timestamps: true });
reminderSchema.index({ user: 1, message: 1 }, { unique: true });
reminderSchema.index({ user: 1, dueAt: 1 });
export const Reminder = mongoose.model("Reminder", reminderSchema);
