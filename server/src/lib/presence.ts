const RECONNECT_GRACE_MS = 5_000;

export function createPresenceTracker({ fetchSockets, publishOnline, recordLastSeen, reportError }: {
  fetchSockets: () => Promise<{ data?: { userId?: string } }[]>;
  publishOnline: (online: string[]) => void;
  recordLastSeen: (userId: string, disconnectedAt: Date) => PromiseLike<unknown>;
  reportError: (error: unknown) => void;
}) {
  const pending = new Map<string, ReturnType<typeof setTimeout>>();

  async function connectedUsers() {
    const sockets = await fetchSockets();
    return new Set(sockets.map((socket) => socket.data?.userId).filter((id): id is string => !!id));
  }

  function publish(connected: Set<string>) {
    publishOnline([...new Set([...connected, ...pending.keys()])]);
  }

  return {
    connected(userId: string) {
      clearTimeout(pending.get(userId));
      pending.delete(userId);
      void connectedUsers().then(publish).catch(reportError);
    },
    disconnected(userId: string) {
      const disconnectedAt = new Date();
      clearTimeout(pending.get(userId));
      const timer = setTimeout(async () => {
        try {
          const connected = await connectedUsers();
          if (pending.get(userId) !== timer) return;
          pending.delete(userId);
          publish(connected);
          if (!connected.has(userId)) await recordLastSeen(userId, disconnectedAt);
        } catch (error) {
          if (pending.get(userId) === timer) pending.delete(userId);
          reportError(error);
        }
      }, RECONNECT_GRACE_MS);
      pending.set(userId, timer);
      timer.unref();
    },
  };
}
