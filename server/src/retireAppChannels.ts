import type { Db } from "mongodb";

// Read raw documents so the archive retains the old URL, visibility and membership
// even though the current Channel schema no longer knows those fields.
export async function retireAppChannels(db: Db) {
  const channels = db.collection("channels");
  const apps = await channels.find({ type: "app" }).toArray();
  if (!apps.length) return;

  // Copy before cleanup and remove the originals last. A restart after any
  // partial failure can repeat every step without duplicating archive records.
  await db.collection("retiredAppChannels").bulkWrite(apps.map(app => ({
    replaceOne: { filter: { _id: app._id }, replacement: app, upsert: true },
  })));
  const ids = { $in: apps.map(app => app._id) };
  await db.collection("users").updateMany(
    { starredChannels: ids }, { $pull: { starredChannels: ids } },
  );
  // Leave the original #name in the message body.
  await db.collection("messages").updateMany(
    { "mentionedChannels.channelId": ids },
    { $pull: { mentionedChannels: { channelId: ids } } },
  );
  await db.collection("reads").deleteMany({ channel: ids });
  await channels.deleteMany({ _id: ids, type: "app" });
}
