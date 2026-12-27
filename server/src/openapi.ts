export function openApiDocument() {
  return {
    openapi: "3.0.3",
    info: {
      title: "Echo API",
      version: "0.1.0",
      description: "REST API for Echo messaging and incoming webhooks.",
    },
    security: [{ bearerAuth: [] }],
    components: {
      securitySchemes: {
        bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
      },
      schemas: {
        MessageActions: {
          type: "object",
          required: ["webhookUrl", "webhookSecret", "items"],
          description: "One final choice per item across all participants. The signed message_action.responded webhook includes actionId and response { value: button ID, label: button label }. The receiver handles any lasting effect.",
          properties: {
            webhookUrl: { type: "string", format: "uri", description: "Public HTTPS endpoint" },
            webhookSecret: { type: "string", minLength: 16, maxLength: 256, writeOnly: true },
            items: {
              type: "array", minItems: 1, maxItems: 5,
              items: {
                type: "object", required: ["id", "label"],
                properties: {
                  id: { type: "string", pattern: "^[a-zA-Z0-9_-]{1,64}$" },
                  label: { type: "string", maxLength: 100 },
                  details: { type: "string", maxLength: 500 },
                  buttonLabel: { type: "string", maxLength: 32, default: "Approve" },
                  declineButtonLabel: { type: "string", maxLength: 32, default: "Decline" },
                  buttons: {
                    type: "array", minItems: 1, maxItems: 8,
                    description: "IDs must be unique within the item. Omit for legacy approved/declined responses and labels Approved/Declined.",
                    items: {
                      type: "object", required: ["id", "label"],
                      properties: {
                        id: { type: "string", pattern: "^[a-zA-Z0-9_-]{1,64}$" },
                        label: { type: "string", maxLength: 32 },
                        style: { type: "string", enum: ["primary", "secondary", "danger"], default: "secondary" },
                      },
                    },
                    example: [
                      { id: "accept", label: "Accept", style: "primary" },
                      { id: "decline", label: "Decline", style: "danger" },
                      { id: "always_accept", label: "Always accept" },
                    ],
                  },
                },
              },
            },
          },
        },
        MessageCard: {
          type: "object",
          required: ["title", "url"],
          properties: {
            eyebrow: { type: "string", maxLength: 120, example: "Build #1842" },
            title: { type: "string", maxLength: 300, example: "Client production build failed" },
            description: { type: "string", maxLength: 1000 },
            url: { type: "string", format: "uri", maxLength: 2048 },
            color: { type: "string", description: "Named theme color or #RRGGBB", example: "red" },
            titleColor: { type: "string", description: "Named theme color or #RRGGBB", example: "red" },
            timestamp: { type: "string", format: "date-time", description: "Event time in ISO 8601 Zulu format ending in Z", example: "2026-09-10T10:15:00Z" },
            attributes: {
              type: "array",
              maxItems: 12,
              items: {
                type: "object",
                required: ["label", "value"],
                properties: {
                  label: { type: "string", maxLength: 64, example: "Status" },
                  value: { type: "string", maxLength: 400, example: "Failed" },
                  type: { type: "string", enum: ["text", "user"], default: "text" },
                },
              },
            },
          },
        },
        CalendarMeetingInput: {
          type: "object",
          required: ["title", "description", "startsAt", "endsAt", "guestIds"],
          properties: {
            title: { type: "string", maxLength: 160 },
            description: { type: "string", maxLength: 4000 },
            startsAt: { type: "string", format: "date-time" },
            endsAt: { type: "string", format: "date-time" },
            guestIds: { type: "array", maxItems: 50, items: { type: "string", pattern: "^[a-f0-9]{24}$" } },
            visibility: { type: "string", enum: ["private", "workspace"] },
            kind: { type: "string", enum: ["event", "outOfOffice", "focus"] },
            room: { type: "string", maxLength: 120 },
            allDayStart: { type: "string", format: "date", nullable: true },
            allDayEnd: { type: "string", format: "date", nullable: true },
            timeZone: { type: "string", maxLength: 80 },
            revision: { type: "integer", minimum: 0 },
            scope: { type: "string", enum: ["occurrence", "following", "series"] },
            repeat: { type: "object", properties: {
              frequency: { type: "string", enum: ["daily", "weekdays", "weekly", "monthly"] },
              count: { type: "integer", minimum: 2, maximum: 52 },
              endOn: { type: "string", format: "date" },
            } },
          },
        },
        CalendarMeeting: {
          type: "object",
          properties: {
            id: { type: "string" },
            organizerId: { type: "string" },
            title: { type: "string" },
            visibility: { type: "string", enum: ["private", "workspace"] },
            description: { type: "string" },
            kind: { type: "string", enum: ["event", "outOfOffice", "focus"] },
            room: { type: "string" },
            allDayStart: { type: "string", format: "date", nullable: true },
            allDayEnd: { type: "string", format: "date", nullable: true },
            timeZone: { type: "string", nullable: true },
            seriesId: { type: "string", nullable: true },
            frequency: { type: "string", nullable: true },
            seriesException: { type: "boolean" },
            startsAt: { type: "string", format: "date-time" },
            endsAt: { type: "string", format: "date-time" },
            revision: { type: "integer" },
            guests: { type: "array", items: { type: "object", properties: {
              userId: { type: "string" }, status: { type: "string", enum: ["pending", "accepted", "tentative", "declined"] },
            } } },
          },
        },
        AutomationMessage: {
          type: "object",
          properties: {
            channelId: { type: "string" },
            channelName: { type: "string" },
            body: { type: "string" },
            text: { type: "string" },
            externalKey: { type: "string" },
            idempotencyKey: { type: "string" },
            threadKey: { type: "string" },
            status: { type: "string", example: "failed" },
            title: { type: "string", example: "Deploy failed" },
            fields: {
              oneOf: [
                { type: "object", additionalProperties: { type: "string" } },
                {
                  type: "array",
                  items: {
                    type: "object",
                    properties: { name: { type: "string" }, value: { type: "string" } },
                  },
                },
              ],
            },
          },
        },
      },
    },
    paths: {
      "/api/health": {
        get: {
          security: [],
          summary: "Health check",
          responses: { 200: { description: "Server is running" } },
        },
      },
      "/api/openapi.json": {
        get: {
          security: [],
          summary: "OpenAPI document",
          responses: { 200: { description: "OpenAPI JSON" } },
        },
      },
      "/api/calendar": {
        get: {
          summary: "List calendar celebrations for a month",
          parameters: [{ name: "month", in: "query", required: true, schema: { type: "string", pattern: "^[1-9]\d{3}-(0[1-9]|1[0-2])$" } }],
          responses: { 200: { description: "Calendar events" }, 400: { description: "Invalid month" } },
        },
      },
      "/api/calendar/meetings": {
        get: {
          summary: "List visible meetings and busy blocks in a date range",
          parameters: [
            { name: "start", in: "query", required: true, schema: { type: "string", format: "date-time" } },
            { name: "end", in: "query", required: true, schema: { type: "string", format: "date-time" } },
            { name: "firstDay", in: "query", schema: { type: "string", format: "date" } },
            { name: "endDay", in: "query", schema: { type: "string", format: "date" } },
            { name: "person", in: "query", schema: { type: "string", pattern: "^[a-f0-9]{24}$" } },
          ],
          responses: { 200: { description: "Visible meetings and busy blocks" }, 400: { description: "Invalid range or calendar dates" } },
        },
        post: {
          summary: "Create a meeting or recurring meeting series",
          requestBody: { required: true, content: { "application/json": { schema: { allOf: [
            { $ref: "#/components/schemas/CalendarMeetingInput" },
            { type: "object", properties: { repeat: { type: "object" } } },
          ] } } } },
          responses: { 201: { description: "Created meeting" }, 400: { description: "Invalid meeting details" } },
        },
      },
      "/api/calendar/meetings/{id}": {
        patch: {
          summary: "Update a meeting occurrence or series",
          parameters: [
            { name: "id", in: "path", required: true, schema: { type: "string" } },
          ],
          requestBody: { required: true, content: { "application/json": { schema: { allOf: [
            { $ref: "#/components/schemas/CalendarMeetingInput" },
            { type: "object", required: ["revision", "scope"] },
          ] } } } },
          responses: { 200: { description: "Updated meeting" }, 400: { description: "Invalid meeting details" }, 409: { description: "Stale revision" } },
        },
        delete: {
          summary: "Cancel a meeting occurrence or series",
          parameters: [
            { name: "id", in: "path", required: true, schema: { type: "string" } },
            { name: "scope", in: "query", schema: { type: "string", enum: ["occurrence", "following", "series"], default: "occurrence" } },
          ],
          responses: { 200: { description: "Meeting canceled" }, 404: { description: "Meeting not found" } },
        },
      },
      "/api/calendar/meetings/{id}/time": {
        patch: {
          summary: "Reschedule a timed meeting",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["revision", "startsAt", "endsAt"], properties: {
            revision: { type: "integer", minimum: 0 }, startsAt: { type: "string", format: "date-time" }, endsAt: { type: "string", format: "date-time" }, restoreException: { type: "boolean" },
          } } } } },
          responses: { 200: { description: "Rescheduled meeting" }, 409: { description: "Stale revision" } },
        },
      },
      "/api/calendar/meetings/{id}/rsvp": {
        put: {
          summary: "Respond to a meeting invitation",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["status", "scope"], properties: {
            status: { type: "string", enum: ["accepted", "tentative", "declined"] }, scope: { type: "string", enum: ["occurrence", "following", "series"] },
          } } } } },
          responses: { 200: { description: "Updated RSVP" }, 404: { description: "Meeting not found" } },
        },
      },
      "/api/calendar/availability": {
        post: {
          summary: "Find busy blocks for users in a date range",
          requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["start", "end", "userIds"], properties: {
            start: { type: "string", format: "date-time" }, end: { type: "string", format: "date-time" }, userIds: { type: "array", minItems: 1, maxItems: 51, items: { type: "string" } }, excludeMeetingId: { type: "string" },
          } } } } },
          responses: { 200: { description: "Busy blocks grouped by user id" }, 400: { description: "Invalid range or users" } },
        },
      },
      "/api/calendar/reminders": {
        get: { summary: "List calendar reminders", responses: { 200: { description: "Calendar reminder events" } } },
      },
      "/api/calendar/inbox": {
        get: { summary: "List invitations and calendar updates", responses: { 200: { description: "Calendar inbox" } } },
      },
      "/api/channels": {
        get: {
          summary: "List channels or browse the public channel catalog",
          parameters: [
            { name: "scope", in: "query", schema: { type: "string", enum: ["all"] } },
            { name: "catalog", in: "query", schema: { type: "string", enum: ["1"] } },
            { name: "q", in: "query", schema: { type: "string", maxLength: 100 } },
            {
              name: "membership",
              in: "query",
              schema: { type: "string", enum: ["all", "joined", "available"] },
            },
            { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100 } },
            { name: "cursor", in: "query", schema: { type: "string" } },
          ],
          responses: {
            200: { description: "Channel list or paginated public-channel catalog" },
            400: { description: "Invalid cursor" },
          },
        },
      },
      "/api/channels/by-name/{name}": {
        get: {
          summary: "Find a channel by name",
          parameters: [{ name: "name", in: "path", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Channel info" }, 404: { description: "Not found" } },
        },
      },
      "/api/channels/{channelName}/messages": {
        post: {
          summary: "Send a message to a channel by name or id",
          parameters: [{ name: "channelName", in: "path", required: true, schema: { type: "string" } }],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    body: { type: "string" },
                    parentId: { type: "string" },
                    broadcastToChannel: { type: "boolean", description: "When replying in a thread, also surface the reply in the channel timeline." },
                    attachments: { type: "array" },
                    actions: { $ref: "#/components/schemas/MessageActions" },
                    card: { $ref: "#/components/schemas/MessageCard" },
                    survey: {
                      type: "object",
                      required: ["question", "options"],
                      properties: {
                        question: { type: "string", maxLength: 500 },
                        allowMultiple: { type: "boolean" },
                        options: { type: "array", minItems: 2, maxItems: 10, items: { type: "object", properties: { label: { type: "string" } } } },
                      },
                    },
                  },
                },
              },
            },
          },
          responses: { 201: { description: "Message created" } },
        },
      },
      "/api/channels/{channelId}/messages/{messageId}/actions/{actionId}/respond": {
        post: {
          summary: "Choose one button on an Echo Actions item",
          parameters: ["channelId", "messageId", "actionId"].map(name => ({
            name, in: "path", required: true, schema: { type: "string" },
          })),
          requestBody: {
            required: true,
            content: { "application/json": { schema: {
              type: "object", required: ["decision"],
              properties: {
                decision: { type: "string", description: "Configured button ID, or approved/declined for legacy actions", example: "always_accept" },
              },
            } } },
          },
          responses: {
            200: { description: "Choice recorded" },
            400: { description: "Unknown button" },
            404: { description: "Action unavailable" },
            409: { description: "Already answered" },
          },
        },
      },
      "/api/channels/{channelId}/messages/{messageId}": {
        patch: {
          summary: "Edit a message authored by the caller",
          parameters: [
            { name: "channelId", in: "path", required: true, schema: { type: "string" } },
            { name: "messageId", in: "path", required: true, schema: { type: "string" } },
          ],
          requestBody: {
            required: true,
            content: { "application/json": { schema: {
              type: "object",
              properties: {
                body: { type: "string", maxLength: 4000 },
                attachments: { type: "array" },
              },
            } } },
          },
          responses: {
            200: { description: "Updated message" },
            400: { description: "Empty or invalid message body" },
            403: { description: "Caller cannot edit this message" },
            404: { description: "Channel or message not found" },
          },
        },
      },
      "/api/users/{username}/messages": {
        post: {
          summary: "Send a direct message by username",
          parameters: [{ name: "username", in: "path", required: true, schema: { type: "string" } }],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    body: { type: "string" },
                    parentId: { type: "string" },
                    attachments: { type: "array" },
                    card: { $ref: "#/components/schemas/MessageCard" },
                    survey: { $ref: "#/paths/~1api~1channels~1{channelName}~1messages/post/requestBody/content/application~1json/schema/properties/survey" },
                  },
                },
              },
            },
          },
          responses: { 201: { description: "Direct message created" } },
        },
      },
      "/api/channels/{channelId}/messages/{messageId}/survey-vote": {
        post: {
          summary: "Vote on a survey",
          parameters: [
            { name: "channelId", in: "path", required: true, schema: { type: "string" } },
            { name: "messageId", in: "path", required: true, schema: { type: "string" } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["optionIds"],
                  properties: { optionIds: { type: "array", items: { type: "string" } } },
                },
              },
            },
          },
          responses: { 200: { description: "Updated survey" }, 400: { description: "Invalid selection" } },
        },
      },
      "/api/channels/{channelId}/messages/{messageId}/reactions": {
        post: {
          summary: "Toggle or explicitly set an emoji reaction on a message",
          parameters: [
            { name: "channelId", in: "path", required: true, schema: { type: "string" } },
            { name: "messageId", in: "path", required: true, schema: { type: "string" } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["emoji"],
                  properties: {
                    emoji: { type: "string", maxLength: 64, example: "👍" },
                    present: { type: "boolean", description: "Set true/false for an idempotent add/remove; omit to toggle." },
                  },
                },
              },
            },
          },
          responses: {
            200: { description: "Updated reaction summary with the caller's resulting present state and whether it changed" },
            400: { description: "Invalid emoji" },
            403: { description: "Access denied" },
            404: { description: "Message not found" },
          },
        },
      },
      "/api/webhooks": {
        get: { summary: "List incoming webhooks", responses: { 200: { description: "Webhook list" } } },
        post: {
          summary: "Create an incoming webhook",
          requestBody: {
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    name: { type: "string" },
                    channelId: { type: "string" },
                    channelName: { type: "string" },
                  },
                },
              },
            },
          },
          responses: { 201: { description: "Webhook created; token returned once" } },
        },
      },
      "/api/webhooks/{token}": {
        post: {
          security: [],
          summary: "Post to an incoming webhook",
          parameters: [
            { name: "token", in: "path", required: true, schema: { type: "string" } },
            { name: "Idempotency-Key", in: "header", schema: { type: "string" } },
          ],
          requestBody: {
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/AutomationMessage" },
              },
            },
          },
          responses: { 200: { description: "Message updated/deduped" }, 201: { description: "Message created" } },
        },
      },
      "/api/webhooks/{id}": {
        delete: {
          summary: "Delete an incoming webhook",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Webhook deleted" } },
        },
      },
    },
  };
}
