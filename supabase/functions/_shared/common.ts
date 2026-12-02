// Shared helpers for RunCalendar edge functions.
import { createClient } from "npm:@supabase/supabase-js@2";

export const APP_URL = "https://giorgosanas.github.io/runcalendar/";
export const POLAR_CLIENT_ID = Deno.env.get("POLAR_CLIENT_ID") ?? "9656e7d2-3497-460e-8548-1b9f6303741d";
// Must match the redirect URL registered in the Polar admin exactly.
export const POLAR_REDIRECT = "https://bdhqktzwchswzwlmrpmd.supabase.co/functions/v1/polar-callback";

export const cors: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
};

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}

// Service-role client: bypasses RLS, so only ever use it for the signed-in user's own rows.
export const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

export async function getUser(req: Request) {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data?.user) return null;
  return data.user;
}

export * from "./polar.ts";
