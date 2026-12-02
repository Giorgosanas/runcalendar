// Pull the runner's Polar workouts (last 30 days) into their RunCalendar.
import { admin, cors, getUser, json, mergeDay, type PolarExercise } from "../_shared/common.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const user = await getUser(req);
  if (!user) return json({ error: "not logged in" }, 401);

  const { data: link } = await admin.from("wearable_links").select("access_token").eq("user_id", user.id).eq("provider", "polar").maybeSingle();
  if (!link) return json({ error: "not connected" }, 404);

  const res = await fetch("https://www.polaraccesslink.com/v3/exercises", {
    headers: { Authorization: `Bearer ${link.access_token}`, Accept: "application/json" },
  });
  if (res.status === 401 || res.status === 403) return json({ error: "reconnect" }, 409);
  if (!res.ok && res.status !== 204) { console.error("polar exercises", res.status, await res.text()); return json({ error: "polar unavailable" }, 502); }
  const list: PolarExercise[] = res.status === 204 ? [] : await res.json();

  // Group by the local start date Polar reports.
  const byDate = new Map<string, PolarExercise[]>();
  for (const e of Array.isArray(list) ? list : []) {
    const d = (e.start_time ?? "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
    byDate.set(d, [...(byDate.get(d) ?? []), e]);
  }

  let imported = 0, skipped = 0;
  if (byDate.size) {
    const dates = [...byDate.keys()];
    const { data: rows } = await admin.from("runs").select("date, data").eq("sync_id", user.id).in("date", dates);
    const existing = new Map((rows ?? []).map((r) => [r.date, r.data]));
    const upserts = [];
    for (const [date, exs] of byDate) {
      const merged = mergeDay(existing.get(date), exs);
      if (merged) { upserts.push({ sync_id: user.id, date, data: merged }); imported += exs.length; }
      else if (exs.some((e) => !(existing.get(date)?.polarIds ?? []).includes(e.id))) skipped += 1;
    }
    if (upserts.length) {
      const { error } = await admin.from("runs").upsert(upserts, { onConflict: "sync_id,date" });
      if (error) { console.error("save runs", error); return json({ error: "save failed" }, 500); }
    }
  }
  await admin.from("wearable_links").update({ last_sync: new Date().toISOString() }).eq("user_id", user.id).eq("provider", "polar");
  return json({ imported, skipped, found: Array.isArray(list) ? list.length : 0 });
});
