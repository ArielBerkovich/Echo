import mongoose from "mongoose";

const messageSchema = new mongoose.Schema(
  {
    channel: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Channel",
      required: true,
      index: true,
    },
    author: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    // Body is optional when the message carries one or more attachments.
    body: {
      type: String, default: "", trim: true,
      validate: {
        validator(value: string) {
          return value == null || !!this.annualCelebration || this.forwardedFrom?.celebration === true || value.length <= 4000;
        },
        message: "Message body exceeds 4000 characters",
      },
    },
    annualCelebration: {
      type: new mongoose.Schema({
        kind: { type: String, enum: ["birthday", "workAnniversary"], required: true },
        day: { type: String, required: true },
        year: { type: Number, required: true },
        userIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
      }, { _id: false }),
      default: undefined,
    },
    workItems: [{
      _id: false,
      id: { type: String, required: true },
      text: { type: String, required: true, maxlength: 700 },
      title: { type: String, required: true },
      type: { type: String, default: "" },
      url: { type: String, default: "", maxlength: 2048 },
      assignee: {
        _id: false,
        displayName: { type: String, default: "" },
        uniqueName: { type: String, default: "" },
      },
    }],
    // Uploaded files stored in object storage; metadata only lives here.
    attachments: [
      {
        _id: false,
        key: String, // object-storage key
        name: String, // original filename
        size: Number, // bytes
        contentType: String,
        isImage: Boolean,
        width: Number, // natural pixel size (images only, for layout)
        height: Number,
      },
    ],
    // Optional structured survey. `body` remains populated with the question
    // so clients predating surveys still display a useful message.
    survey: {
      type: {
        _id: false,
        question: { type: String, required: true, maxlength: 500 },
        allowMultiple: { type: Boolean, default: false },
        options: [{
          _id: false,
          id: { type: String, required: true, maxlength: 64 },
          label: { type: String, required: true, maxlength: 200 },
          votes: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
        }],
      },
      default: null,
    },
    // A collaborative retrospective board, carried by a normal chat message.
    retro: {
      type: {
        _id: false,
        title: { type: String, required: true, maxlength: 500 },
        items: [{
          _id: false,
          id: { type: String, required: true, maxlength: 64 },
          text: { type: String, required: true, maxlength: 1000 },
          column: { type: String, enum: ["went-well", "to-improve", "backlog", "action-items"], required: true },
          author: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
          link: { type: String, default: null, maxlength: 2048 },
        }],
      },
      default: null,
    },
    // A linked status or summary card supplied by a user or automation.
    card: {
      type: {
        _id: false,
        eyebrow: { type: String, default: "", maxlength: 120 },
        title: { type: String, required: true, maxlength: 300 },
        description: { type: String, default: "", maxlength: 1000 },
        url: { type: String, required: true, maxlength: 2048 },
        color: { type: String, default: "", maxlength: 32 },
        titleColor: { type: String, default: "", maxlength: 32 },
        timestamp: { type: Date, default: null },
        attributes: [{
          _id: false,
          label: { type: String, required: true, maxlength: 64 },
          value: { type: String, required: true, maxlength: 400 },
          type: { type: String, enum: ["text", "user"], default: "text" },
        }],
      },
      default: null,
    },
    // Interactive approval/action requests. The webhook URL is private server
    // metadata and is deliberately omitted from public message JSON.
    actions: {
      type: {
        webhookUrl: { type: String, default: null, maxlength: 2048 },
        webhookSecretCiphertext: { type: String, default: null, maxlength: 1024 },
        items: [{
          _id: false,
          id: { type: String, required: true, maxlength: 64 },
          label: { type: String, required: true, maxlength: 100 },
          buttons: {
            type: [{
              _id: false,
              id: { type: String, required: true, maxlength: 64 },
              label: { type: String, required: true, maxlength: 32 },
              style: { type: String, enum: ["primary", "secondary", "danger"], default: "secondary" },
            }],
            default: undefined,
          },
          buttonLabel: { type: String, default: "Approve", maxlength: 32 },
          declineButtonLabel: { type: String, default: "Decline", maxlength: 32 },
          details: { type: String, default: "", maxlength: 500 },
          response: {
            type: {
              value: { type: String, required: true, maxlength: 64 },
              label: { type: String, required: true, maxlength: 100 },
              userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
              displayName: { type: String, required: true, maxlength: 64 },
              username: { type: String, required: true, maxlength: 32 },
              respondedAt: { type: Date, required: true },
            },
            default: null,
          },
        }],
      },
      default: null,
    },
    questionnaire: {
      type: {
        webhookUrl: { type: String, default: null, maxlength: 2048 },
        webhookSecretCiphertext: { type: String, default: null, maxlength: 1024 },
        questions: [{
          _id: false,
          id: { type: String, required: true, maxlength: 64 },
          prompt: { type: String, required: true, maxlength: 500 },
          description: { type: String, default: "", maxlength: 500 },
          allowMultiple: { type: Boolean, default: false },
          allowCustomAnswer: { type: Boolean, default: true },
          options: [{ _id: false, id: { type: String, required: true, maxlength: 64 }, label: { type: String, required: true, maxlength: 200 }, description: { type: String, default: "", maxlength: 300 } }],
        }],
        submissions: [{
          _id: false,
          userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
          displayName: { type: String, required: true, maxlength: 64 },
          username: { type: String, required: true, maxlength: 32 },
          submittedAt: { type: Date, required: true },
          answers: [{
            _id: false,
            questionId: { type: String, required: true, maxlength: 64 },
            optionIds: [{ type: String, maxlength: 64 }],
            customAnswer: { type: String, default: "", maxlength: 1000 },
          }],
        }],
      },
      default: null,
    },
    // "user" messages are normal; "system" are join/create event logs.
    kind: { type: String, enum: ["user", "system"], default: "user" },
    // Set on thread replies — points at the root message of the thread.
    parentId: { type: mongoose.Schema.Types.ObjectId, ref: "Message", default: null, index: true },
    // When true, a thread reply is also surfaced in the channel timeline.
    broadcastToChannel: { type: Boolean, default: false, index: true },
    // Denormalized activity fields. These let /api/activity use indexed lookups
    // instead of scanning recent message bodies with regexes.
    mentionedUserIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "User", index: true }],
    // Group mentions are resolved at send time. Keeping the recipient snapshot
    // makes notification/audit behavior stable after renames or deletion.
    mentionedGroups: [{
      _id: false,
      provider: { type: String, required: true, default: "echo" },
      id: { type: String, required: true },
      name: { type: String, required: true },
      path: { type: String, required: true, default: "" },
      memberCount: { type: Number, required: true },
      echoMemberIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    }],
    mentionedChannels: [{
      _id: false,
      channelId: { type: mongoose.Schema.Types.ObjectId, ref: "Channel", required: true },
      name: { type: String, required: true },
    }],
    mentionsEveryone: { type: Boolean, default: false, index: true },
    threadRootAuthor: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null, index: true },
    // External automation metadata. `idempotencyKey` prevents duplicate posts
    // from retried CI requests; `externalKey` lets integrations update the same
    // logical message over time.
    idempotencyKey: { type: String, trim: true, maxlength: 128 },
    externalKey: { type: String, trim: true, maxlength: 256 },
    automation: {
      type: {
        _id: false,
        source: { type: String, default: "api", trim: true, maxlength: 32 },
        status: { type: String, default: null, trim: true, maxlength: 32 },
        title: { type: String, default: null, trim: true, maxlength: 200 },
        threadKey: { type: String, default: null, trim: true, maxlength: 256 },
        fields: [
          {
            _id: false,
            name: { type: String, trim: true, maxlength: 64 },
            value: { type: String, trim: true, maxlength: 400 },
          },
        ],
      },
      default: null,
    },
    // Structured admin action attached to Echo's locked-out-user DM. Keeping
    // the target id out of the body lets the server validate one-click OTP
    // issuance without trusting client-supplied user ids.
    passwordHelpRequest: {
      type: {
        _id: false,
        user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
        username: { type: String, required: true },
        status: { type: String, enum: ["pending", "issuing", "issued"], default: "pending" },
        issuedAt: { type: Date, default: null },
        issuedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
      },
      default: null,
    },
    // Set when the author edits the message; drives the "(edited)" label.
    editedAt: { type: Date, default: null },
    // Snapshot of the source when this message was forwarded from elsewhere.
    forwardedFrom: {
      type: {
        _id: false,
        authorName: String, // original author's display name
        authorAvatarUrl: String, // snapshot of the original author's avatar
        channelName: String, // human-readable origin ("#general" or a DM name)
        channelId: String, // source channel id (for the "view original" link)
        messageId: String, // source message id (to jump to it)
        threadId: String, // root thread id when the original was a reply
        channelType: String, // public | private | dm (helps the access hint)
        celebration: Boolean,
      },
      default: null,
    },
    // Optional note written alongside a forwarded message.
    forwardNote: { type: String, default: "", trim: true, maxlength: 4000 },
    // Set when a channel member pins the message.
    pinnedAt: { type: Date, default: null },
    pinnedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    // Emoji reactions: one entry per emoji with the users who reacted.
    reactions: [
      {
        _id: false,
        emoji: String,
        users: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
      },
    ],
  },
  { timestamps: true }
);

// Paginate channel history newest-first by creation time.
messageSchema.index({ channel: 1, createdAt: -1 });

// Full-text search over message bodies (drives /api/search/messages).
messageSchema.index({ body: "text" });

// Supports `from:<user>` search (a sender's messages, newest first).
messageSchema.index({ author: 1, createdAt: -1 });
messageSchema.index({ mentionedUserIds: 1, createdAt: -1 });
messageSchema.index({ mentionsEveryone: 1, channel: 1, createdAt: -1 });
messageSchema.index({ threadRootAuthor: 1, createdAt: -1 });
// The posted message is also the durable record of its date and recipients.
messageSchema.index(
  { "annualCelebration.day": 1, "annualCelebration.kind": 1 },
  { unique: true, partialFilterExpression: { "annualCelebration.day": { $exists: true } } },
);
messageSchema.index(
  { "annualCelebration.kind": 1, "annualCelebration.year": 1, "annualCelebration.userIds": 1 },
  { unique: true, partialFilterExpression: { "annualCelebration.year": { $exists: true } } },
);
messageSchema.index(
  { channel: 1, author: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: {
      idempotencyKey: { $type: "string" },
    },
  }
);
messageSchema.index(
  { channel: 1, author: 1, externalKey: 1 },
  {
    unique: true,
    partialFilterExpression: {
      externalKey: { $type: "string" },
    },
  }
);

messageSchema.methods.toPublicJSON = function () {
  const author = this.author;
  return {
    id: this._id.toString(),
    channelId: this.channel.toString(),
    body: this.body,
    workItems: (this.workItems || []).map((item) => ({
      id: item.id, text: item.text, title: item.title, type: item.type || "", url: item.url || "",
      assignee: item.assignee?.displayName ? { displayName: item.assignee.displayName, uniqueName: item.assignee.uniqueName || "" } : null,
    })),
    createdAt: this.createdAt,
    editedAt: this.editedAt || null,
    kind: this.kind || "user",
    parentId: this.parentId ? this.parentId.toString() : null,
    broadcastToChannel: !!this.broadcastToChannel,
    mentionedUserIds: (this.mentionedUserIds || []).map((id) => id.toString()),
    mentionedGroups: (this.mentionedGroups || []).map((group) => ({
      provider: group.provider || "echo", id: group.id, name: group.name, path: group.path || "", memberCount: group.memberCount,
      echoMemberIds: (group.echoMemberIds || []).map((id) => id.toString()),
    })),
    mentionedChannels: (this.mentionedChannels || []).map((mention) => ({
      channelId: mention.channelId.toString(),
      name: mention.name,
    })),
    mentionsEveryone: !!this.mentionsEveryone,
    externalKey: this.externalKey || null,
    automation: this.automation
      ? {
          source: this.automation.source || "api",
          status: this.automation.status || null,
          title: this.automation.title || null,
          threadKey: this.automation.threadKey || null,
          fields: (this.automation.fields || []).map((f) => ({
            name: f.name,
            value: f.value,
          })),
        }
      : null,
    passwordHelpRequest: this.passwordHelpRequest
      ? {
          userId: this.passwordHelpRequest.user.toString(),
          username: this.passwordHelpRequest.username,
          status: this.passwordHelpRequest.status || "pending",
          issuedAt: this.passwordHelpRequest.issuedAt || null,
          issuedBy: this.passwordHelpRequest.issuedBy
            ? this.passwordHelpRequest.issuedBy.toString()
            : null,
        }
      : null,
    attachments: (this.attachments || []).map((a) => ({
      key: a.key,
      name: a.name,
      size: a.size,
      contentType: a.contentType,
      isImage: a.isImage,
      width: a.width || null,
      height: a.height || null,
      url: `/api/files/${a.key}`,
    })),
    survey: this.survey
      ? {
          question: this.survey.question,
          allowMultiple: !!this.survey.allowMultiple,
          options: (this.survey.options || []).map((o) => ({
            id: o.id,
            label: o.label,
            votes: (o.votes || []).map((id) => id.toString()),
            voteCount: (o.votes || []).length,
          })),
        }
      : null,
    retro: this.retro
      ? {
          title: this.retro.title,
          items: (this.retro.items || []).map((item) => ({
            id: item.id, text: item.text, column: item.column,
            authorId: item.author.toString(), link: item.link || null,
          })),
        }
      : null,
    card: this.card
      ? {
          eyebrow: this.card.eyebrow || "",
          title: this.card.title,
          description: this.card.description || "",
          url: this.card.url,
          color: this.card.color || "",
          titleColor: this.card.titleColor || "",
          timestamp: this.card.timestamp ? this.card.timestamp.toISOString() : null,
          attributes: (this.card.attributes || []).map((attribute) => ({
            label: attribute.label,
            value: attribute.value,
            type: attribute.type || "text",
          })),
        }
      : null,
    actions: this.actions
      ? { items: (this.actions.items || []).map((item) => ({
          id: item.id, label: item.label, details: item.details || "",
          ...(item.buttons?.length
            ? { buttons: item.buttons.map(({ id, label, style }) => ({ id, label, style })) }
            : { buttonLabel: item.buttonLabel || "Approve", declineButtonLabel: item.declineButtonLabel || "Decline" }),
          response: item.response ? {
            value: item.response.value, label: item.response.label,
            userId: item.response.userId.toString(), displayName: item.response.displayName,
            username: item.response.username, respondedAt: item.response.respondedAt,
          } : null,
        })) }
      : null,
    questionnaire: this.questionnaire
      ? {
          questions: (this.questionnaire.questions || []).map((question) => ({
            id: question.id, prompt: question.prompt, description: question.description || "",
            allowMultiple: !!question.allowMultiple, allowCustomAnswer: question.allowCustomAnswer !== false,
            options: (question.options || []).map((option) => ({ id: option.id, label: option.label, description: option.description || "" })),
          })),
          submissions: (this.questionnaire.submissions || []).map((submission) => ({
            userId: submission.userId.toString(), displayName: submission.displayName, username: submission.username,
            submittedAt: submission.submittedAt,
            answers: (submission.answers || []).map((answer) => ({ questionId: answer.questionId, optionIds: answer.optionIds || [], customAnswer: answer.customAnswer || "" })),
          })),
        }
      : null,
    forwardedFrom: this.forwardedFrom
      ? {
          authorName: this.forwardedFrom.authorName,
          ...(this.forwardedFrom.authorAvatarUrl
            ? { authorAvatarUrl: this.forwardedFrom.authorAvatarUrl }
            : {}),
          channelName: this.forwardedFrom.channelName,
          channelId: this.forwardedFrom.channelId || null,
          messageId: this.forwardedFrom.messageId || null,
          threadId: this.forwardedFrom.threadId || null,
          channelType: this.forwardedFrom.channelType || null,
        }
      : null,
    forwardNote: this.forwardNote || "",
    pinnedAt: this.pinnedAt || null,
    pinnedBy: this.pinnedBy ? this.pinnedBy.toString() : null,
    reactions: (this.reactions || []).map((r) => ({
      emoji: r.emoji,
      users: r.users.map((u) => u.toString()),
    })),
    author:
      author && author.toPublicJSON
        ? author.toPublicJSON()
        : author
          ? { id: author.toString() }
          : { id: null, username: "deleted-user", displayName: "Deleted user", avatarUrl: null },
  };
};

export const Message = mongoose.model("Message", messageSchema);
