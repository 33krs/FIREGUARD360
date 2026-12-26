import Constants from "expo-constants";
import { createContext, use, useEffect, useState, type ReactNode } from "react";
import { createClient } from "../api/client.ts";
import { serverAddress } from "../api/server-address.ts";
import { Message } from "../components/ui.tsx";
import {
  endSession,
  restoreSession,
  startSession,
  type AppSession,
} from "./session.ts";
import { tokenStore } from "./token-store.ts";

const address = serverAddress({
  configured: process.env.EXPO_PUBLIC_API_URL,
  devServer: Constants.expoConfig?.hostUri,
  development: __DEV__,
});
const api = address ? createClient(address) : null;

interface SessionValue {
  /** Null while the kept token is being checked. */
  session: AppSession | null;
  signIn(email: string, password: string): Promise<void>;
  signOut(): Promise<void>;
  retry(): void;
}

const SessionContext = createContext<SessionValue | null>(null);

export function useSession(): SessionValue {
  const value = use(SessionContext);
  if (!value) throw new Error("useSession needs a SessionProvider");
  return value;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AppSession | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!api) return;
    let current = true;
    void restoreSession(api, tokenStore).then((next) => {
      if (current) setSession(next);
    });
    return () => {
      current = false;
    };
  }, [attempt]);

  if (!api)
    return <Message>La aplicación no tiene la dirección del servidor.</Message>;

  const value: SessionValue = {
    session,
    async signIn(email, password) {
      setSession(await startSession(api, tokenStore, email, password));
    },
    async signOut() {
      setSession(await endSession(api, tokenStore));
    },
    retry() {
      setSession(null);
      setAttempt((previous) => previous + 1);
    },
  };
  return <SessionContext value={value}>{children}</SessionContext>;
}
