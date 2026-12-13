// "Updating…" in the header while new data loads. The current data stays on
// screen meanwhile (keepPreviousData in main.tsx); this says it is being
// refreshed. Shown only after a short delay, so quick loads don't blink.
import { useIsFetching } from "@tanstack/react-query";
import { useEffect, useState } from "react";

const DELAY_MS = 250;

export function UpdatingIndicator() {
  const fetching = useIsFetching() > 0;
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!fetching) return;
    const id = window.setTimeout(() => setVisible(true), DELAY_MS);
    // When the loads finish (or the effect reruns), hide it again.
    return () => { window.clearTimeout(id); setVisible(false); };
  }, [fetching]);
  return (
    <span className={`app-updating${visible ? " on" : ""}`} role="status" aria-live="polite">
      {visible ? "Updating…" : ""}
    </span>
  );
}
