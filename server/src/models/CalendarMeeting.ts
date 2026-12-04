import mongoose from "mongoose";

const guestSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  status: { type: String, enum: ["pending", "accepted", "tentative", "declined"], default: "pending" },
}, { _id: false });

const calendarMeetingSchema = new mongoose.Schema({
  organizer: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  visibility: { type: String, enum: ["private", "workspace"], default: "private" },
  kind: { type: String, enum: ["event", "outOfOffice", "focus"], default: "event" },
  room: { type: String, default: "" },
  allDayStart: { type: String, default: null },
  allDayEnd: { type: String, default: null },
  timeZone: { type: String, default: null },
  seriesId: { type: mongoose.Schema.Types.ObjectId, default: null },
  frequency: { type: String, enum: ["daily", "weekdays", "weekly", "monthly"], default: null },
  seriesException: { type: Boolean, default: false },
  title: { type: String, required: true },
  description: { type: String, default: "" },
  startsAt: { type: Date, required: true },
  endsAt: { type: Date, required: true },
  guests: { type: [guestSchema], default: [] },
  revision: { type: Number, default: 0 },
}, { timestamps: true });

calendarMeetingSchema.index({ organizer: 1, endsAt: 1 });
calendarMeetingSchema.index({ startsAt: 1 });
calendarMeetingSchema.index({ "guests.user": 1, endsAt: 1 });
calendarMeetingSchema.index({ visibility: 1, endsAt: 1 });
calendarMeetingSchema.index({ organizer: 1, seriesId: 1 });
export const CalendarMeeting = mongoose.model("CalendarMeeting", calendarMeetingSchema);
