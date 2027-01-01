import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./supabase";

interface AuthValue {
  loading: boolean;
  session: Session | null;
  /** This app's own access list decides, not the person's company role. Null means no access. */
  role: "admin" | "staff" | null;
  error: string | null;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<Omit<AuthValue, "signOut">>({ loading: true, session: null, role: null, error: null });
  const [session, setSession] = useState<Session | null | undefined>(undefined);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    // A token refresh hands over a new session object for the same person; keeping the old one stops a reload mid-form.
    const { data } = supabase.auth.onAuthStateChange((_event, s) => setSession((prev) => (prev && prev.user.id === s?.user.id ? prev : s)));
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (session === undefined) return;
    if (!session) return setState({ loading: false, session: null, role: null, error: null });
    let live = true;
    setState((s) => ({ ...s, loading: true }));
    supabase.rpc("lab_my_role").then(({ data, error }) => {
      if (live) setState({ loading: false, session, role: (data as AuthValue["role"]) ?? null, error: error?.message ?? null });
    });
    return () => { live = false; };
  }, [session]);

  return <AuthContext.Provider value={{ ...state, signOut: async () => { await supabase.auth.signOut(); } }}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const v = useContext(AuthContext);
  if (!v) throw new Error("useAuth outside AuthProvider");
  return v;
}
