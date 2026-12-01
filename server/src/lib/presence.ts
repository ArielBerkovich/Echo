const RECONNECT_GRACE_MS = 5_000;

export function createPresenceTracker({
  fetchSockets, findGraceUsers, markDisconnected, publishOnline, recordLastSeen, reportError,
}: {
  fetchSockets: () => Promise<{ data?: { userId?: string } }[]>;
  findGraceUsers: (since: Date) => PromiseLike<string[]>;
  markDisconnected: (userId: string, disconnectedAt: Date) => PromiseLike<unknown>;
  publishOnline: (online: string[]) => void;
  recordLastSeen: (userId: string, disconnectedAt: Date) => PromiseLike<unknown>;
  reportError: (error: unknown) => void;
}) {
  const pending = new Map<string, ReturnType<typeof setTimeout>>();

  async function readPresence(disconnectedAt = 0) {
    const sockets = await fetchSockets();
    const connected = sockets.flatMap(socket => socket.data?.userId ? [socket.data.userId] : []);
    // Read shared grace markers after the socket lookup so a newer disconnect
    // on another replica can protect this roster as well as its own.
    const cutoff = new Date(Math.max(Date.now() - RECONNECT_GRACE_MS, disconnectedAt));
    const grace = await findGraceUsers(cutoff);
    return new Set([...connected, ...grace]);
  }

  function publish(connected: Set<string>) {
    publishOnline([...new Set([...connected, ...pending.keys()])]);
  }

  return {
    connected(userId: string) {
      clearTimeout(pending.get(userId));
      pending.delete(userId);
      void readPresence().then(publish).catch(reportError);
    },
    disconnected(userId: string) {
      const disconnectedAt = new Date();
      clearTimeout(pending.get(userId));
      const marked = Promise.resolve().then(() => markDisconnected(userId, disconnectedAt)).then(
        () => true,
        (error) => { reportError(error); return false; },
      );
      const timer = setTimeout(async () => {
        try {
          const markedSuccessfully = await marked;
          // Timer deadlines and wall-clock timestamps can differ slightly.
          const online = await readPresence(disconnectedAt.getTime());
          if (pending.get(userId) !== timer) return;
          pending.delete(userId);
          publish(online);
          if (markedSuccessfully && !online.has(userId)) await recordLastSeen(userId, disconnectedAt);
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
