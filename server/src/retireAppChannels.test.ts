import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";
import { retireAppChannels } from "./retireAppChannels.js";

const uri = process.env.TEST_MONGO_URI;

test("upgrade archives app channels once and preserves ordinary channels, stars and messages", { skip: !uri }, async () => {
  const id = () => new mongoose.Types.ObjectId();
  const connection = await mongoose.createConnection(uri, { dbName: "echo_upgrade_" + id() }).asPromise();
  const db = connection.db!;
  try {
    const general = { _id: id(), type: "public", name: "general" };
    const apps = ["private", "public"].map(appVisibility => ({
      _id: id(), type: "app", appVisibility, members: [id()], appUrl: "https://example.org/",
    }));
    await db.collection("channels").insertMany([general, ...apps]);
    await db.collection("retiredAppChannels").insertOne(apps[0]); // interrupted upgrade
    await db.collection("users").insertOne({ starredChannels: [apps[0]._id, general._id] });
    const mention = { channelId: general._id, name: "general" };
    const message = { _id: id(), body: "#old #general", mentionedChannels: [mention] };
    await db.collection("messages").insertOne({
      ...message, mentionedChannels: [{ channelId: apps[1]._id, name: "old", desktopOnly: true }, mention],
    });
    await retireAppChannels(db);
    await retireAppChannels(db);
    assert.deepEqual(await db.collection("channels").find().toArray(), [general]);
    assert.deepEqual(await db.collection("retiredAppChannels").find().sort({ _id: 1 }).toArray(), apps);
    assert.deepEqual((await db.collection("users").findOne())?.starredChannels, [general._id]);
    assert.deepEqual(await db.collection("messages").findOne(), message);
  } finally {
    await db.dropDatabase();
    await connection.close();
  }
});
