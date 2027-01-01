import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

/** The settings this build is missing, if any. main.tsx shows them instead of a blank page. */
export const missingSettings = [
  !url && "VITE_SUPABASE_URL",
  !key && "VITE_SUPABASE_PUBLISHABLE_KEY",
].filter(Boolean) as string[];

// With settings missing the app never calls Supabase (main.tsx stops first); the
// placeholders only keep this module from throwing while it loads.
export const supabase = createClient(url || "https://settings-missing.invalid", key || "settings-missing", {
  auth: { persistSession: true, autoRefreshToken: true },
});
