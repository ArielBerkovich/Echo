import mongoose from "mongoose";

const calendarNoticeSchema = new mongoose.Schema({
  recipients: [{ type: mongoose.Schema.Types.ObjectId, ref: "User", required: true }],
  meeting: { type: mongoose.Schema.Types.ObjectId, ref: "CalendarMeeting" },
  title: { type: String, required: true },
  startsAt: { type: Date, required: true },
  endsAt: Date,
  allDayStart: String,
  kind: { type: String, enum: ["updated", "canceled", "removed"], required: true },
  createdAt: { type: Date, default: Date.now, expires: "30d" },
});

calendarNoticeSchema.index({ recipients: 1, createdAt: -1 });
export const CalendarNotice = mongoose.model("CalendarNotice", calendarNoticeSchema);
