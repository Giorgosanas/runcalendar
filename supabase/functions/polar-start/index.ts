// Step 1 of "Connect Polar": remember who is connecting, then send them to Polar's login page.
import { admin, cors, getUser, json, POLAR_CLIENT_ID, POLAR_REDIRECT } from "../_shared/common.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const user = await getUser(req);
  if (!user) return json({ error: "not logged in" }, 401);

  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const state = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  await admin.from("oauth_states").delete().lt("created_at", new Date(Date.now() - 60 * 60 * 1000).toISOString());
  const { error } = await admin.from("oauth_states").insert({ state, user_id: user.id, provider: "polar" });
  if (error) return json({ error: "could not start" }, 500);

  const url = new URL("https://flow.polar.com/oauth2/authorization");
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", POLAR_CLIENT_ID);
  url.searchParams.set("redirect_uri", POLAR_REDIRECT);
  url.searchParams.set("scope", "accesslink.read_all");
  url.searchParams.set("state", state);
  return json({ url: url.toString() });
});
