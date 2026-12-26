import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useMarkdownRenderer } from "./useMarkdownRenderer.js";

test("remounted feeds share a renderer only while workspace inputs match", () => {
  const client = new QueryClient();
  const users = [{ username: "alex" }];
  const channels = [{ id: "1", name: "general", type: "public" }];
  client.setQueryData(["workspace", "channels"], channels);
  client.setQueryData(["workspace", "settings"], {});
  function mount(name = "alex", visible = channels) {
    let renderer;
    function Feed() {
      renderer = useMarkdownRenderer(users, name, [], visible);
      return null;
    }
    renderToString(createElement(QueryClientProvider, { client }, createElement(Feed)));
    return renderer;
  }
  const original = mount();
  assert.equal(typeof original, "function");
  assert.equal(mount(), original);
  const unread = channels.map(channel => ({ ...channel, unread: 5, unreadMentions: 2 }));
  client.setQueryData(["workspace", "channels"], unread);
  assert.equal(mount("alex", unread), original);
  for (const change of [{ id: "2" }, { name: "renamed" }, { type: "private" }, { appVisibility: "private" }]) {
    assert.notEqual(mount("alex", [{ ...channels[0], ...change }]), original);
  }
  assert.notEqual(mount("sam"), original);
  assert.notEqual(mount("alex", []), original);
  client.setQueryData(["workspace", "channels"], []);
  assert.notEqual(mount(), original);
  client.clear();
});
