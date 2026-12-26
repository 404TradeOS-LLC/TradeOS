"use client";

import { useEffect, useState } from "react";

/**
 * Connectivity state following the shipped Today / Field pattern
 * (`navigator.onLine` + `online` / `offline` listeners). Initial state is
 * online so the first server-rendered paint never flashes an offline
 * notice; the effect corrects it on mount. `navigator.onLine` only
 * proves a network interface exists, not that TradeOS is reachable —
 * copy built on this must not promise a save will land.
 */
export function useOnlineStatus(): boolean {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  return online;
}
