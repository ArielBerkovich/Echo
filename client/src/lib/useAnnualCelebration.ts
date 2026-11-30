import { useEffect } from "react";

type ClaimCelebration = (date: string, claimId: string) => Promise<{ show: boolean }>;

export function useAnnualCelebration(
  accountId: string | null | undefined,
  monthDay: string | null | undefined,
  claimCelebration: ClaimCelebration,
  onShow: (year: number) => void,
  firstYear = 0,
) {
  useEffect(() => {
    if (!accountId || !monthDay) return;
    let timer: ReturnType<typeof setTimeout>;
    let checkedDate = "";
    let pendingDate = "";
    let cancelled = false;
    const claimId = Array.from(crypto.getRandomValues(new Uint8Array(16)),
      byte => byte.toString(16).padStart(2, "0")).join("");

    function checkCelebration() {
      clearTimeout(timer);
      if (document.visibilityState !== "visible" || !document.hasFocus()) return;

      const now = new Date();
      const month = String(now.getMonth() + 1).padStart(2, "0");
      const day = String(now.getDate()).padStart(2, "0");
      const date = `${now.getFullYear()}-${month}-${day}`;
      if (pendingDate === date) {
        pendingDate = "";
        onShow(now.getFullYear());
      }
      if (now.getFullYear() >= firstYear && monthDay === `${month}-${day}` && checkedDate !== date) {
        checkedDate = date;
        claimCelebration(date, claimId).then(({ show }) => {
          if (!cancelled && show) {
            pendingDate = date;
            checkCelebration();
          }
        }).catch(() => {
          if (cancelled) return;
          checkedDate = "";
          clearTimeout(timer);
          timer = setTimeout(checkCelebration, 30_000);
        });
      }

      // Use the next local midnight so DST changes don't shift the check.
      const nextMidnight = new Date(now);
      nextMidnight.setHours(24, 0, 0, 0);
      timer = setTimeout(checkCelebration, nextMidnight.getTime() - now.getTime());
    }

    checkCelebration();
    document.addEventListener("visibilitychange", checkCelebration);
    window.addEventListener("focus", checkCelebration);
    window.addEventListener("blur", checkCelebration);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", checkCelebration);
      window.removeEventListener("focus", checkCelebration);
      window.removeEventListener("blur", checkCelebration);
    };
  }, [accountId, monthDay, claimCelebration, onShow, firstYear]);
}
