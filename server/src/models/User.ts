import mongoose from "mongoose";

export function canUseEchoPassword(user) {
  return user.echoPasswordEnabled === true || (user.authOrigin !== "rhsso" && !user.rhssoSubject);
}

// Validate a recurring month and day in a leap year.
export function isBirthday(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{2}-\d{2}$/.test(value) || value.length !== 5) return false;
  const date = new Date(`2000-${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(5, 10) === value;
}

export function isBirthDate(birthday: unknown, birthYear: unknown, now = new Date()): boolean {
  if (!isBirthday(birthday) || typeof birthYear !== "number" || !Number.isInteger(birthYear)
      || birthYear < 1000 || birthYear > now.getUTCFullYear()) return false;
  const value = `${birthYear}-${birthday}`;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value && date <= now;
}

export function ageOnDate(birthday: string | null, birthYear: number | null, now = new Date()): number | null {
  if (!isBirthDate(birthday, birthYear, now)) return null;
  const today = now.toISOString().slice(5, 10);
  return now.getUTCFullYear() - birthYear - Number(today < birthday);
}

export function organizationTenureYears(startDate: unknown, now = new Date()): number | null {
  if (typeof startDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(startDate) || Number(startDate.slice(0, 4)) < 1000) return null;
  const date = new Date(`${startDate}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== startDate || date > now) return null;
  const today = now.toISOString().slice(5, 10);
  return now.getUTCFullYear() - Number(startDate.slice(0, 4)) - Number(today < startDate.slice(5));
}

const userSchema = new mongoose.Schema(
  {
    username: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      minlength: 2,
      maxlength: 32,
      match: /^[a-z0-9_.-]+$/,
    },
    organizationStartDate: { type: String, default: null },
    organizationAnniversaryCelebrationYear: { type: Number, default: 0 },
    organizationAnniversaryCelebrationClaimId: { type: String, default: null },
    birthdayCelebrationYear: { type: Number, default: 0 },
    birthdayCelebrationClaimId: { type: String, default: null },
    birthYear: { type: Number, default: null },
    birthday: { type: String, default: null, validate: (value) => value === null || isBirthday(value) },
    firstName: { type: String, trim: true, maxlength: 64 },
    lastName: { type: String, trim: true, maxlength: 64 },
    displayName: { type: String, required: true, trim: true, maxlength: 64 },
    passwordHash: { type: String, required: true },
    // RHSSO accounts start with a placeholder hash until an admin issues a password.
    echoPasswordEnabled: { type: Boolean, default: false },
    // RHSSO login matches the username. Issuer and subject are metadata only.
    rhssoIssuer: { type: String, default: undefined },
    rhssoSubject: { type: String, default: undefined },
    // Records how this Echo person was originally created. A migrated local
    // account keeps "local" here even when its current login becomes RHSSO.
    authOrigin: { type: String, enum: ["local", "rhsso"], default: "local" },
    // Identity replacement is intentionally one-time.
    migratedAt: { type: Date, default: null },
    // Object-storage key for the user's uploaded profile picture (optional).
    avatarKey: { type: String, default: null },
    // Built-in avatar asset used by service identities such as Azure DevOps.
    avatarUrlOverride: { type: String, default: null },
    // The first registered user becomes the workspace admin.
    isAdmin: { type: Boolean, default: false },
    deprecated: { type: Boolean, default: false },
    hidden: { type: Boolean, default: false },
    // Set when an admin issues a one-time password; the user must choose a new
    // password before they can use the app again.
    mustResetPassword: { type: Boolean, default: false },
    otpExpiresAt: { type: Date, default: null },
    tokenVersion: { type: Number, default: 0 },
    lastSeenAt: { type: Date, default: null },
    announceBirthday: { type: Boolean, default: true },
    announceWorkAnniversary: { type: Boolean, default: true },
    presenceDisconnectedAt: { type: Date, index: { sparse: true } },
    // Has this user completed the first-run walkthrough? (Per-account, not
    // per-browser, so it follows them across devices.)
    onboarded: { type: Boolean, default: false },
    // Legacy Activity-panel timestamp, retained for upgrade compatibility.
    activitySeenAt: { type: Date, default: null },
    // Frozen legacy read markers preserve read state when upgrading to item reads.
    activityReadBaseline: { type: mongoose.Schema.Types.Mixed, default: null },
    // Activity entries the user explicitly dismissed from their feed.
    dismissedActivityIds: [{ type: String }],
    // Messages this user has saved ("save for later" / bookmark).
    savedMessages: [{ type: mongoose.Schema.Types.ObjectId, ref: "Message" }],
    // Other users this user has marked as VIP (their DMs get a pinned section).
    vips: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    // Channels this user has marked for quick access in the Starred section.
    starredChannels: [{ type: mongoose.Schema.Types.ObjectId, ref: "Channel" }],
    notificationDefaults: { type: String, enum: ["mentions", "all"], default: "mentions" },
    calendarReminders: { type: Boolean, default: false },
    notificationDisplay: { type: String, enum: ["minimized", "always"], default: "minimized" },
    conversationNotifications: { type: Map, of: String, default: {} },
  },
  { timestamps: true }
);

// Never leak the password hash to clients.
userSchema.methods.toPublicJSON = function () {
  return {
    id: this._id.toString(),
    username: this.username,
    displayName: this.displayName,
    avatarUrl: this.avatarUrlOverride || (this.avatarKey ? `/api/files/${this.avatarKey}` : null),
    isAdmin: !!this.isAdmin,
    deprecated: !!this.deprecated,
    hidden: !!this.hidden,
    canChangePassword: canUseEchoPassword(this),
    mustResetPassword: !!this.mustResetPassword,
    onboarded: !!this.onboarded,
    birthday: this.isAdmin ? null : (this.birthday ?? null),
    birthYear: this.isAdmin ? null : (this.birthYear ?? null),
  };
};

userSchema.methods.toSelfJSON = function () {
  return {
    ...this.toPublicJSON(),
    organizationStartDate: this.isAdmin ? null : (this.organizationStartDate ?? null),
    announceBirthday: !this.isAdmin && this.announceBirthday !== false,
    announceWorkAnniversary: !this.isAdmin && this.announceWorkAnniversary !== false,
  };
};

export const User = mongoose.model("User", userSchema);
