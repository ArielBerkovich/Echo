import mongoose from "mongoose";

const channelSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      minlength: 1,
      maxlength: 64,
      // Channel names are lowercase and contain no spaces.
      match: /^[a-z][a-z0-9_-]*$/,
    },
    type: { type: String, enum: ["public", "private", "dm", "app"], default: "public" },
    appUrl: { type: String, trim: true, maxlength: 2048, default: null },
    appVisibility: { type: String, enum: ["public", "private"], default: "public" },
    // Short one-liner shown in the header; longer "about" text for the details panel.
    topic: { type: String, default: "", trim: true, maxlength: 250 },
    description: { type: String, default: "", trim: true, maxlength: 2000 },
    members: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    // Users who have removed this DM from their sidebar (re-shown on a new message).
    hiddenFor: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    managers: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    // When enabled, only the channel creator and delegated managers can post.
    readOnly: { type: Boolean, default: false },
    isArchived: { type: Boolean, default: false },
    // Explicit user archives retain membership; legacy deleted channels lack this date.
    archivedAt: { type: Date, default: null },
    external: {
      type: { type: String, enum: ["allure"], default: null },
      projectId: { type: String, trim: true, maxlength: 200, default: null },
    },
  },
  { timestamps: true }
);

// Catalog browsing always scopes by visibility/archive status and sorts by
// name. Membership filters use the companion multikey index.
channelSchema.index({ type: 1, isArchived: 1, name: 1 });
channelSchema.index({ type: 1, isArchived: 1, members: 1, name: 1 });

channelSchema.methods.toPublicJSON = function () {
  return {
    id: this._id.toString(),
    name: this.name,
    type: this.type,
    appUrl: this.type === "app" ? (this.appUrl || null) : null,
    appVisibility: this.type === "app" ? (this.appVisibility || "public") : null,
    topic: this.topic || "",
    description: this.description || "",
    memberCount: this.members.length,
    members: this.members.map((m) => m.toString()),
    createdBy: this.createdBy.toString(),
    managers: (this.managers || []).map((m) => m.toString()),
    readOnly: !!this.readOnly,
    createdAt: this.createdAt,
    isArchived: this.isArchived,
    archivedAt: this.archivedAt || null,
    external: this.external?.type ? {
      type: this.external.type,
      projectId: this.external.projectId,
      reportUrl: this.external.type === "allure"
        ? `/api/integrations/allure/projects/${encodeURIComponent(this.external.projectId)}/report-url`
        : null,
    } : null,
  };
};

export function isChannelManager(channel, userId) {
  const id = userId?.toString();
  return !!id && (
    channel.createdBy?.toString() === id ||
    (channel.managers || []).some((managerId) => managerId.toString() === id)
  );
}

export function canPostToChannel(channel, userId) {
  return channel.type !== "app" && !channel.isArchived && (!channel.readOnly || isChannelManager(channel, userId));
}

export function isChannelMember(channel, userId) {
  const id = userId?.toString();
  return !!id && channel.members.some((memberId) => memberId.toString() === id);
}

// Public channels can be previewed by non-members, but participation always
// requires membership. Keep this separate from public-channel visibility.
export function canParticipateInChannel(channel, userId) {
  return channel.type !== "app" && !channel.isArchived && isChannelMember(channel, userId);
}

export const Channel = mongoose.model("Channel", channelSchema);
