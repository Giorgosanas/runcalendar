// Disconnect Polar: tell Polar to revoke access, then forget the token. Imported runs stay.
import { admin, cors, getUser, json } from "../_shared/common.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const user = await getUser(req);
  if (!user) return json({ error: "not logged in" }, 401);
  const { data: link } = await admin.from("wearable_links").select("access_token, provider_user_id").eq("user_id", user.id).eq("provider", "polar").maybeSingle();
  if (link?.provider_user_id) {
    const r = await fetch(`https://www.polaraccesslink.com/v3/users/${encodeURIComponent(link.provider_user_id)}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${link.access_token}` },
    });
    if (!r.ok && r.status !== 404) console.warn("polar deregister", r.status);
  }
  await admin.from("wearable_links").delete().eq("user_id", user.id).eq("provider", "polar");
  return json({ ok: true });
});
