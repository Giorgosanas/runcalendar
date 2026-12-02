// Step 2: Polar sends the runner back here after they approve. Exchange the code for a token,
// register the runner with Polar, store the token (server-side only), then return to the app.
// No login token arrives here (it's a browser redirect from Polar), so the one-time `state`
// value created by polar-start is what proves which RunCalendar user this is.
import { admin, APP_URL, POLAR_CLIENT_ID, POLAR_REDIRECT } from "../_shared/common.ts";

const back = (status: string) => Response.redirect(`${APP_URL}?polar=${status}`, 302);

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (url.searchParams.get("error") || !code || !state) return back("cancelled");

  const { data: st } = await admin.from("oauth_states").select("user_id, created_at").eq("state", state).eq("provider", "polar").maybeSingle();
  if (!st) return back("expired");
  await admin.from("oauth_states").delete().eq("state", state);
  if (Date.now() - Date.parse(st.created_at) > 15 * 60 * 1000) return back("expired");

  const secret = Deno.env.get("POLAR_CLIENT_SECRET");
  if (!secret) return back("not_configured");

  const tokenRes = await fetch("https://polarremote.com/v2/oauth2/token", {
    method: "POST",
    headers: {
      Authorization: "Basic " + btoa(`${POLAR_CLIENT_ID}:${secret}`),
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json;charset=UTF-8",
    },
    body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: POLAR_REDIRECT }),
  });
  if (!tokenRes.ok) { console.error("polar token", tokenRes.status, await tokenRes.text()); return back("error"); }
  const tok = await tokenRes.json();
  if (!tok.access_token) return back("error");

  const reg = await fetch("https://www.polaraccesslink.com/v3/users", {
    method: "POST",
    headers: { Authorization: `Bearer ${tok.access_token}`, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ "member-id": st.user_id }),
  });
  if (!(reg.ok || reg.status === 409)) { console.error("polar register", reg.status, await reg.text()); return back("error"); }

  const { error } = await admin.from("wearable_links").upsert({
    user_id: st.user_id,
    provider: "polar",
    provider_user_id: tok.x_user_id != null ? String(tok.x_user_id) : null,
    access_token: tok.access_token,
    token_expires_at: tok.expires_in ? new Date(Date.now() + tok.expires_in * 1000).toISOString() : null,
    connected_at: new Date().toISOString(),
  }, { onConflict: "user_id,provider" });
  if (error) { console.error("store link", error); return back("error"); }
  return back("connected");
});
