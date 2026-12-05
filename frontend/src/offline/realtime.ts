import { RealtimeClient } from "@supabase/realtime-js";

/**
 * Subscribe to a group's broadcast channel (`group:<token>`, event `change`). The payload is never trusted or applied:
 * any event only triggers a refetch of the snapshot from the backend. Returns an unsubscribe function.
 * Without VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY (local e2e) this is a no-op and polling covers it.
 */
export function subscribeToGroup(token: string, onChange: () => void): () => void {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
  if (!url || !key) return () => {};
  const client = new RealtimeClient(`${url.replace(/\/$/, "")}/realtime/v1`, { params: { apikey: key } });
  const channel = client.channel(`group:${token}`, { config: { broadcast: { self: false } } });
  channel.on("broadcast", { event: "change" }, () => onChange()).subscribe();
  return () => {
    void channel.unsubscribe();
    client.disconnect();
  };
}
