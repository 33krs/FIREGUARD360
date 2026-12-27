import Constants from "expo-constants";
import {
  createContext,
  use,
  useEffect,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { createClient } from "../api/client.ts";
import { serverAddress } from "../api/server-address.ts";
import { Message } from "../components/ui.tsx";
import { createCopy } from "../offline/copy.ts";
import { openCopyDatabase } from "../offline/database.ts";
import {
  createSessionController,
  type AppSession,
  type SessionController,
} from "./session.ts";
import { tokenStore } from "./token-store.ts";

const address = serverAddress({
  configured: process.env.EXPO_PUBLIC_API_URL,
  devServer: Constants.expoConfig?.hostUri,
  development: __DEV__,
});
const sessions = address
  ? createSessionController(createClient(address), tokenStore, {
      copy: createCopy(openCopyDatabase),
    })
  : null;

interface SessionValue {
  /** Null while the kept token is being checked. */
  session: AppSession | null;
  signIn: SessionController["signIn"];
  signOut: SessionController["signOut"];
  ask: SessionController["ask"];
  reading: SessionController["reading"];
  send: SessionController["send"];
  takeCopy: SessionController["takeCopy"];
  retry(): void;
}

const SessionContext = createContext<SessionValue | null>(null);

export function useSession(): SessionValue {
  const value = use(SessionContext);
  if (!value) throw new Error("useSession needs a SessionProvider");
  return value;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  if (!sessions)
    return <Message>La aplicación no tiene la dirección del servidor.</Message>;
  return <Sessions controller={sessions}>{children}</Sessions>;
}

function Sessions({
  controller,
  children,
}: {
  controller: SessionController;
  children: ReactNode;
}) {
  const session = useSyncExternalStore(
    controller.subscribe,
    controller.current,
  );
  useEffect(() => {
    void controller.open();
  }, [controller]);

  const value: SessionValue = {
    session,
    signIn: controller.signIn,
    signOut: controller.signOut,
    ask: controller.ask,
    reading: controller.reading,
    send: controller.send,
    takeCopy: controller.takeCopy,
    retry: () => void controller.open(),
  };
  return <SessionContext value={value}>{children}</SessionContext>;
}
