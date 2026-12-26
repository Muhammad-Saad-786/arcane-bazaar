import { createClient } from "@supabase/supabase-js";
import { getSupabaseServerConfig } from "./env.js";

let cachedKey = "";
let cachedClient = null;

export function getSupabaseAdmin(env = process.env) {
  const { url, serviceRoleKey } = getSupabaseServerConfig(env);
  const cacheId = `${url}|${serviceRoleKey.slice(-12)}`;
  if (cachedClient && cachedKey === cacheId) {
    return cachedClient;
  }

  cachedKey = cacheId;
  cachedClient = createClient(url, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      headers: {
        "X-Client-Info": "arcane-bazaar-payments-server",
      },
    },
  });

  return cachedClient;
}
