import { useCallback, useEffect, useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../api.js";
import { queryKeys } from "./queryClient.js";
import { readJson, writeJson } from "./storage.js";

const scrollStorageKey = (userId) => `echo.scroll.${userId}`;

export function useConversationCache(userId) {
  const queryClient = useQueryClient();
  // Positions are read on navigation. Recording them should not render App.
  const scroll = useMemo(() => {
    const key = userId && scrollStorageKey(userId);
    const value = key ? readJson(key, {}) : {};
    const positions = value && typeof value === "object" && !Array.isArray(value) ? value : {};
    let timer: ReturnType<typeof setTimeout> | undefined;
    function flush() {
      if (timer === undefined) return;
      clearTimeout(timer);
      timer = undefined;
      writeJson(key, positions);
    }
    function schedule() {
      if (!key) return;
      clearTimeout(timer);
      timer = setTimeout(flush, 150);
    }
    return {
      positions,
      flush,
      remember(channelId, state) {
        const previous = positions[channelId];
        if (previous?.scrollTop === state.scrollTop && previous?.atBottom === state.atBottom) return;
        positions[channelId] = state;
        schedule();
      },
      clear(channelId) {
        if (!positions[channelId]) return;
        delete positions[channelId];
        schedule();
      },
    };
  }, [userId]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) scroll.flush();
    };
    window.addEventListener("pagehide", scroll.flush);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", scroll.flush);
      document.removeEventListener("visibilitychange", onVisibility);
      scroll.flush();
    };
  }, [scroll]);

  const cacheMessages = useCallback((channelId, messages) => {
    queryClient.setQueryData(queryKeys.messages(channelId), { messages });
  }, [queryClient]);

  const getCachedMessages = useCallback((channelId) =>
    queryClient.getQueryData(queryKeys.messages(channelId))?.messages || null,
  [queryClient]);

  const prefetchMessages = useCallback((channelId) => {
    if (!channelId) return;
    queryClient.prefetchQuery({
      queryKey: queryKeys.messages(channelId),
      queryFn: () => api.getMessages(channelId),
    });
  }, [queryClient]);

  return {
    scrollStates: scroll.positions,
    cacheMessages,
    getCachedMessages,
    rememberScrollState: scroll.remember,
    clearScrollState: scroll.clear,
    prefetchMessages,
  };
}
