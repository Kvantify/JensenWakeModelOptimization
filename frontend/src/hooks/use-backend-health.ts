import { getApiUrl } from "@/config/api";
import { useEffect, useState } from "react";

export type BackendStatus = "checking" | "online" | "offline";

/** Poll the backend `/health` endpoint. */
export const useBackendHealth = (intervalMs = 10000): BackendStatus => {
  const [status, setStatus] = useState<BackendStatus>("checking");

  useEffect(() => {
    let cancelled = false;
    let controller: AbortController | null = null;

    const check = async () => {
      controller?.abort();
      controller = new AbortController();
      const timeout = setTimeout(() => controller?.abort(), 3000);
      try {
        const response = await fetch(getApiUrl("HEALTH"), { signal: controller.signal });
        if (!cancelled) setStatus(response.ok ? "online" : "offline");
      } catch {
        if (!cancelled) setStatus("offline");
      } finally {
        clearTimeout(timeout);
      }
    };

    check();
    const id = setInterval(check, intervalMs);
    return () => {
      cancelled = true;
      clearInterval(id);
      controller?.abort();
    };
  }, [intervalMs]);

  return status;
};
