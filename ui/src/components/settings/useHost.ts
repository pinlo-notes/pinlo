import { useEffect, useState } from "react";

import { platform } from "../../platform";

/** Whether this host has the desktop surfaces; `null` until the host answers. */
export function useHasDesktopSurfaces(): boolean | null {
  const [has, setHas] = useState<boolean | null>(null);
  useEffect(() => {
    let cancelled = false;
    void platform()
      .then((host) => {
        if (!cancelled) setHas(host.hasDesktopSurfaces);
      })
      .catch(() => {
        if (!cancelled) setHas(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return has;
}

export function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
