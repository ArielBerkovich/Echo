export type WhatsNewItem = {
  title: string;
  description?: string;
  category: "New" | "Improved" | "Fixed";
};

export type WhatsNewRelease = {
  id: string;
  title: string;
  summary: string;
  items: WhatsNewItem[];
};

// Keep release notes in the renderer so they work for air-gapped deployments
// and always match the desktop binary that shipped them.
const RELEASES: Record<string, WhatsNewRelease> = {
  "0.71.0": {
    id: "0.71.0",
    title: "What's new in 0.71.0",
    summary: "Catch up on unread messages, refine searches, and read conversations more comfortably across screen sizes.",
    items: [
      {
        title: "Sidebar indicators",
        description: "See direct mentions separately from other unread messages.",
        category: "Improved",
      },
      {
        title: "Unread messages in background tabs",
        description: "Messages stay unread while your Echo tab is hidden.",
        category: "Fixed",
      },
      {
        title: "Remove a search filter",
        description: "When a search returns no results, remove one filter and keep the rest of your query.",
        category: "New",
      },
      {
        title: "Workspace sizing",
        description: "Message spacing and layout adapt to laptop screens and larger displays.",
        category: "Improved",
      },
    ],
  },
  "0.70.0": {
    id: "0.70.0",
    title: "What's new in 0.70.0",
    summary: "Explore Echo with refreshed navigation and sign-in, star App Channels, and use new desktop shortcuts.",
    items: [
      {
        title: "Refreshed navigation and sign-in",
        description: "A clearer workspace navigation and sign-in experience, with a new Horizon theme.",
        category: "Improved",
      },
      {
        title: "App Channel stars",
        description: "Star App Channels to keep them easy to find.",
        category: "New",
      },
      {
        title: "Desktop full-screen shortcut",
        description: "Press F11 to toggle full-screen mode.",
        category: "New",
      },
    ],
  },
  "0.69.0": {
    id: "0.69.0",
    title: "What's new in 0.69.0",
    summary: "Respond to action requests and complete questionnaires directly in Echo.",
    items: [
      {
        title: "Action requests",
        description: "Approve or decline requests directly from interactive messages.",
        category: "New",
      },
      {
        title: "Questionnaires",
        description: "Answer questions, review your responses, and submit them directly in chat.",
        category: "New",
      },
      {
        title: "Calendar API documentation",
        description: "Find calendar endpoints and examples in Echo's API documentation.",
        category: "Improved",
      },
    ],
  },
  "0.68.0": {
    id: "0.68.0",
    title: "What's new in 0.68.0",
    summary: "Forward multiple messages together, in conversation order.",
    items: [
      {
        title: "Multi-message forwarding",
        description: "Select several messages and forward them together to channels or direct messages.",
        category: "New",
      },
    ],
  },
  "0.67.0": {
    id: "0.67.0",
    title: "What's new in 0.67.0",
    summary: "Open embedded apps in Echo Desktop, archive and restore channels, and keep attachment drafts when switching conversations.",
    items: [
      {
        title: "App Channels",
        description: "Open an HTTPS app inside an Echo Desktop channel.",
        category: "New",
      },
      {
        title: "Channel archiving",
        description: "Archive channels and restore them when you need them again.",
        category: "New",
      },
      {
        title: "Attachment drafts",
        description: "Unsent attachments stay with their draft when you switch conversations.",
        category: "Fixed",
      },
    ],
  },
  "0.66.0": {
    id: "0.66.0",
    title: "What's new in 0.66.0",
    summary: "Review workspace activity and open shared file and folder links in the Windows desktop app.",
    items: [
      {
        title: "Workspace analytics",
        description: "Admins can view message trends, active users and channels, and system health in Settings.",
        category: "New",
      },
      {
        title: "Windows file and folder links",
        description: "Open shared Windows file and folder paths directly from messages in the Windows desktop app.",
        category: "New",
      },
    ],
  },
  "0.65.0": {
    id: "0.65.0",
    title: "What's new in 0.65.0",
    summary: "Plan your week with Echo Calendar, manage reminders, and recognize teammates with a familiar people picker.",
    items: [
      {
        title: "Echo Calendar",
        description: "Create meetings, invite teammates, and manage availability from your workspace.",
        category: "New",
      },
      {
        title: "Reminders",
        description: "Set reminders for yourself and get notified about upcoming meetings and messages.",
        category: "New",
      },
      {
        title: "Medal giver picker",
        description: "Choose medal recipients with Echo's people picker.",
        category: "Improved",
      },
    ],
  },
  "0.64.0": {
    id: "0.64.0",
    title: "What's new in 0.64.0",
    summary: "Personalize your Echo Honors medals with new Echo emblems.",
    items: [
      {
        title: "Echo emblems",
        description: "Choose the Echo logo or a gold Echo emblem when designing a custom medal.",
        category: "New",
      },
    ],
  },
  "0.63.0": {
    id: "0.63.0",
    title: "What's new in 0.63.0",
    summary: "Give custom Echo Honors medals their own look with more shapes, colors, and emblems.",
    items: [
      {
        title: "Custom medal designer",
        description: "Choose from more medal shapes, set ribbon and metal colors separately, and preview your design as you make changes.",
        category: "Improved",
      },
      {
        title: "Medal emblems",
        description: "Choose from more emblem designs, including a lighthouse, a dragon, and a compass rose.",
        category: "New",
      },
    ],
  },
  "0.62.0": {
    id: "0.62.0",
    title: "What's new in 0.62.0",
    summary: "Recognize teammates with Echo Honors, celebrate birthdays and work anniversaries together, and see when someone was last online.",
    items: [
      {
        title: "Echo Honors",
        description: "Award teammates medals, create custom medals, and view recognitions on profiles.",
        category: "New",
      },
      {
        title: "Birthday and work anniversary celebrations",
        description: "Group milestone posts to reduce channel clutter.",
        category: "Improved",
      },
      {
        title: "Last seen online",
        description: "See when a teammate was last active in their profile.",
        category: "New",
      },
    ],
  },
  "0.61.1": {
    id: "0.61.1",
    title: "What's new in 0.61.1",
    summary: "This update includes a small fix for celebrations.",
    items: [
      {
        title: "Celebration display",
        category: "Fixed",
      },
    ],
  },
  "0.61.0": {
    id: "0.61.0",
    title: "What's new in 0.61.0",
    summary: "Echo profiles now show birthdays and years at your organization, and Echo celebrates both milestones with you.",
    items: [
      {
        title: "Birthdays and work anniversaries",
        description: "Add your birthday and organization start date to your profile. Echo shows a birthday indicator to teammates on your birthday and displays a personal celebration on your birthday and work anniversary.",
        category: "New",
      },
    ],
  },
  "0.60.0": {
    id: "0.60.0",
    title: "What's new in 0.60.0",
    summary: "If you’re locked out of RHSSO, you can now recover access to your Echo account with help from a workspace admin.",
    items: [
      {
        title: "Password recovery for RHSSO accounts",
        description: "Use Forgot password? to request a temporary password from your workspace admin. After setting an Echo password, you can sign in to the same account with either RHSSO or your username and Echo password.",
        category: "New",
      },
    ],
  },
  "0.59.0": {
    id: "0.59.0",
    title: "What's new in 0.59.0",
    summary: "Fix search with hidden users.",
    items: [
      {
        title: "Fix search with hidden users",
        category: "Fixed",
      },
    ],
  },
  "0.58.0": {
    id: "0.58.0",
    title: "What's new in 0.58.0",
    summary: "Manage user visibility independently, control AI rephrasing, and get more reliable desktop startup and sign-in.",
    items: [
      {
        title: "User visibility controls",
        description: "Admins can hide users from discovery independently of archiving, and find archived accounts and possible duplicates to hide in bulk.",
        category: "New",
      },
      {
        title: "AI rephrasing controls",
        description: "Admins can enable message rephrasing separately from thread summaries. Rephrasing is disabled by default.",
        category: "Improved",
      },
      {
        title: "Desktop startup",
        description: "Fixed a crash when launching the packaged desktop app.",
        category: "Fixed",
      },
      {
        title: "RHSSO account matching",
        description: "Sign-in now matches accounts by username more reliably.",
        category: "Fixed",
      },
    ],
  },
  "0.57.0": {
    id: "0.57.0",
    title: "What's new in 0.57.0",
    summary: "Rephrase messages with AI and review suggestions before applying them.",
    items: [
      {
        title: "AI message rephrasing",
        description: "Use AI to rephrase a draft, then review the suggestion before updating your message.",
        category: "New",
      },
    ],
  },
  "0.56.1": {
    id: "0.56.1",
    title: "What's new in 0.56.1",
    summary: "Mention multiple people on the same line more reliably.",
    items: [
      {
        title: "Consecutive mentions",
        description: "Mention suggestions now appear correctly when adding another mention on the same line.",
        category: "Fixed",
      },
    ],
  },
  "0.56.0": {
    id: "0.56.0",
    title: "What's new in 0.56.0",
    summary: "Navigate composer history more easily and get clearer AI thread summaries.",
    items: [
      {
        title: "Composer history navigation",
        description: "Improved navigation through previous composer entries.",
        category: "Improved",
      },
      {
        title: "AI summary presentation",
        description: "AI thread summaries are now easier to read and understand.",
        category: "Improved",
      },
    ],
  },
  "0.55.0": {
    id: "0.55.0",
    title: "What's new in 0.55.0",
    summary: "Edit messages through the API, move through workspaces faster, and get more reliable conversations and automation.",
    items: [
      {
        title: "REST message editing",
        description: "Edit messages through Echo's REST API.",
        category: "New",
      },
      {
        title: "Workspace navigation shortcuts",
        description: "Move between workspace views with keyboard shortcuts.",
        category: "New",
      },
      {
        title: "Persistent desktop zoom shortcuts",
        description: "Adjust and retain desktop zoom settings with keyboard shortcuts.",
        category: "New",
      },
      {
        title: "Markdown thread summaries",
        description: "Thread summaries now render Markdown for clearer formatting.",
        category: "Improved",
      },
      {
        title: "Reliability improvements",
        description: "Improve search and directory queries, scheduled message retries, API validation, socket handling, and error recovery.",
        category: "Fixed",
      },
    ],
  },
  "0.54.0": {
    id: "0.54.0",
    title: "What's new in 0.54.0",
    summary: "Choose how notifications appear, find messages by display name, and keep private channel lists up to date.",
    items: [
      {
        title: "Notification display preference",
        description: "Choose how notifications are displayed in your preferences.",
        category: "New",
      },
      {
        title: "Search by display name",
        description: "Find messages by searching for a person's display name.",
        category: "Improved",
      },
      {
        title: "Private channel lists",
        description: "Keep private channels visible to members after channel updates.",
        category: "Fixed",
      },
    ],
  },
  "0.53.0": {
    id: "0.53.0",
    title: "What's new in 0.53.0",
    summary: "Add groups to channels, view group memberships in profiles, and customize Azure DevOps work item links.",
    items: [
      {
        title: "Add groups to channels",
        description: "Add a group to a channel and manage its members there.",
        category: "New",
      },
      {
        title: "Group memberships in profiles",
        description: "See which groups a user belongs to from their profile.",
        category: "New",
      },
      {
        title: "Custom Azure DevOps links",
        description: "Set a custom URL format for Azure DevOps work items.",
        category: "Improved",
      },
    ],
  },
  "0.52.0": {
    id: "0.52.0",
    title: "What's new in 0.52.0",
    summary: "Link Azure DevOps work items in messages and see channel member counts at a glance.",
    items: [
      {
        title: "Azure DevOps work item links",
        description: "Show work item titles when you include #ID references in messages. Configure token expiration reminders in Settings.",
        category: "New",
      },
      {
        title: "Channel member counts",
        description: "See the member count beside the member button in channel headers.",
        category: "Improved",
      },
    ],
  },
  "0.50.1": {
    id: "0.50.1",
    title: "What's new in 0.50.1",
    summary: "A maintenance update for Echo.",
    items: [
      {
        title: "Stability improvements",
        category: "Fixed",
      },
    ],
  },
  "0.50.0": {
    id: "0.50.0",
    title: "What's new in 0.50.0",
    summary: "A new Rose theme for a softer, pink-accented Echo experience.",
    items: [
      {
        title: "Rose theme",
        description: "Choose the new Rose theme in Settings, with light and dark variants.",
        category: "New",
      },
    ],
  },
  "0.49.0": {
    id: "0.49.0",
    title: "What's new in 0.49.0",
    summary: "Full-screen desktop controls.",
    items: [
      {
        title: "Full-screen desktop view",
        description: "Toggle full-screen mode from Desktop settings.",
        category: "New",
      },
    ],
  },
  "0.48.0": {
    id: "0.48.0",
    title: "What's new in 0.48.0",
    summary: "AI thread summary settings, GIF emoji uploads, and interface refinements.",
    items: [
      {
        title: "AI thread summary settings",
        description: "Configure the AI integration used for thread catch-up summaries directly from Settings.",
        category: "New",
      },
      {
        title: "GIF custom emoji uploads",
        description: "Upload animated GIFs as custom emoji.",
        category: "New",
      },
      {
        title: "Interface refinements",
        description: "Improved RTL emoji navigation, walkthrough targeting, and workspace spacing.",
        category: "Improved",
      },
    ],
  },
  "0.47.1": {
    id: "0.47.1",
    title: "What's new in 0.47.1",
    summary: "Simpler setup for thread catch-up summaries.",
    items: [
      {
        title: "Thread summary configuration",
        description: "Helm deployments can now create the API key Secret automatically from a supplied key, while keeping existing credentials unchanged.",
        category: "Improved",
      },
    ],
  },
  "0.47.0": {
    id: "0.47.0",
    title: "What's new in 0.47.0",
    summary: "Thread catch-up summaries and more predictable composer formatting.",
    items: [
      {
        title: "Thread catch-up summaries",
        description: "Catch up on decisions, next steps, and open questions, with links to supporting replies. Available when enabled by your administrator.",
        category: "New",
      },
      {
        title: "Composer formatting",
        description: "Typed and pasted Markdown stays literal outside Markdown sections, and HTML-like text is preserved.",
        category: "Fixed",
      },
    ],
  },
  "0.46.0": {
    id: "0.46.0",
    title: "What's new in 0.46.0",
    summary: "Recent channels, user archiving, and visual improvements.",
    items: [
      {
        title: "Recent channels",
        description: "Quickly return to channels you visited recently.",
        category: "New",
      },
      {
        title: "User archiving",
        description: "Admins can archive and restore users in Settings.",
        category: "New",
      },
      {
        title: "Visual improvements",
        description: "Conversation surfaces use a more neutral look.",
        category: "Improved",
      },
      {
        title: "Composer and text fixes",
        description: "List shortcuts and code pasting work more reliably, and right-to-left text around mentions and display names renders correctly.",
        category: "Fixed",
      },
    ],
  },
  "0.45.0": {
    id: "0.45.0",
    title: "What's new in 0.45.0",
    summary: "Find unread conversations faster.",
    items: [
      {
        title: "Unread conversations",
        description: "Filter the sidebar to show only channels and direct messages with unread messages.",
        category: "New",
      },
    ],
  },
  "0.44.0": {
    id: "0.44.0",
    title: "What's new in 0.44.0",
    summary: "UI improvements across Echo.",
    items: [
      {
        title: "UI improvements",
        description: "Refined Echo's layout, spacing, and responsive behavior for a smoother experience across screen sizes.",
        category: "Improved",
      },
    ],
  },
  "0.43.0": {
    id: "0.43.0",
    title: "What's new in 0.43.0",
    summary: "MCP integration, conversation notifications, and image editing.",
    items: [
      {
        title: "Echo MCP integration",
        description: "Connect Echo via MCP from Settings, with API token setup.",
        category: "New",
      },
      {
        title: "Conversation notification controls",
        description: "Follow, notify, or mute conversations and threads.",
        category: "New",
      },
      {
        title: "Image editing",
        description: "Crop and annotate images before sending.",
        category: "New",
      },
    ],
  },
  "0.42.0": {
    id: "0.42.0",
    title: "What's new in 0.42.0",
    summary: "UI improvements, bug fixes, and clearer thread timestamps.",
    items: [
      {
        title: "Thread timestamps",
        description: "See when messages were posted in threads.",
        category: "New",
      },
      {
        title: "UI improvements",
        description: "Improved workspace layout across screen sizes and refined the edit composer.",
        category: "Improved",
      },
      {
        title: "Bug fixes",
        description: "Fixed sending custom emoji-only messages.",
        category: "Fixed",
      },
    ],
  },
  "0.41.0": {
    id: "0.41.0",
    title: "What's new in 0.41.0",
    summary: "UI improvements.",
    items: [
      {
        title: "UI improvements",
        category: "Improved",
      },
    ],
  },
  "0.40.0": {
    id: "0.40.0",
    title: "What's new in 0.40.0",
    summary: "Share thread replies more naturally and keep Echo up to date with less interruption.",
    items: [
      {
        title: "Also send to channel",
        description: "Share thread replies in the channel while keeping them linked to the original thread.",
        category: "New",
      },
      {
        title: "Seamless Echo updates",
        description: "After you confirm an update, Echo applies it silently.",
        category: "Improved",
      },
    ],
  },
  "0.39.0": {
    id: "0.39.0",
    title: "What's new in 0.39.0",
    summary: "Four focused updates for your everyday work in Echo.",
    items: [
      {
        title: "Groups",
        description: "Create and manage Echo groups for the people you work with.",
        category: "New",
      },
      {
        title: "Channel renames",
        description: "Channel managers can rename channels.",
        category: "New",
      },
      {
        title: "Outdated browser warnings",
        description: "Echo now warns users about outdated Chromium browsers.",
        category: "New",
      },
      {
        title: "Right-to-left chats",
        description: "RTL languages now render naturally, with optional RTL UI support available in Settings.",
        category: "Improved",
      },
    ],
  },
};

// Preview content lets the release flow be reviewed in a regular browser
// before the native desktop version is published.
const ALL_RELEASES = Object.values(RELEASES);
const PREVIEW_RELEASES: WhatsNewRelease[] = ALL_RELEASES;

export function isNativeDesktop() {
  return typeof window !== "undefined" && Boolean(window.echoDesktopConfig?.appVersion);
}

export function isWhatsNewPreview() {
  return typeof window !== "undefined"
    && new URLSearchParams(window.location.search).get("whats-new-preview") === "1";
}

export function getWhatsNewRelease(version = "") {
  return RELEASES[version] || null;
}

export function getWhatsNewReleases(version = "", preview = false) {
  if (preview) return PREVIEW_RELEASES;
  return getWhatsNewRelease(version) ? ALL_RELEASES : [];
}

export function whatsNewStorageKey(releaseId: string) {
  return `echo.whats-new.seen.v1.${releaseId}`;
}

export function hasSeenWhatsNew(releaseId: string) {
  try {
    return localStorage.getItem(whatsNewStorageKey(releaseId)) === "true";
  } catch {
    return false;
  }
}

export function markWhatsNewSeen(releaseId: string) {
  try {
    localStorage.setItem(whatsNewStorageKey(releaseId), "true");
  } catch {
    // The modal remains usable when storage is unavailable.
  }
}
