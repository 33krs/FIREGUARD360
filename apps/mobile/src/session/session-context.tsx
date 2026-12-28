import Constants from "expo-constants";
import {
  createContext,
  use,
  useEffect,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { AppState } from "react-native";
import { createClient } from "../api/client.ts";
import { serverAddress } from "../api/server-address.ts";
import { Message } from "../components/ui.tsx";
import { createCopy } from "../offline/copy.ts";
import { openCopyDatabase } from "../offline/database.ts";
import { phoneNotifier } from "../reminders/notifier.ts";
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
      notifier: phoneNotifier,
    })
  : null;

interface SessionValue {
  /** Null while the kept token is being checked. */
  session: AppSession | null;
  signIn: SessionController["signIn"];
  signOut: SessionController["signOut"];
  ask: SessionController["ask"];
  reading: SessionController["reading"];
  record: SessionController["record"];
  sync: SessionController["sync"];
  discard: SessionController["discard"];
  pending: ReturnType<SessionController["pending"]>;
  takeCopy: SessionController["takeCopy"];
  reminding: SessionController["reminding"];
  remind: SessionController["remind"];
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
  const pending = useSyncExternalStore(
    controller.subscribe,
    controller.pending,
  );
  useEffect(() => {
    void controller.open();
  }, [controller]);
  // Back in front, the signal may be back too.
  useEffect(() => {
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") void controller.sync();
    });
    return () => listener.remove();
  }, [controller]);

  const value: SessionValue = {
    session,
    signIn: controller.signIn,
    signOut: controller.signOut,
    ask: controller.ask,
    reading: controller.reading,
    record: controller.record,
    sync: controller.sync,
    discard: controller.discard,
    pending,
    takeCopy: controller.takeCopy,
    reminding: controller.reminding,
    remind: controller.remind,
    retry: () => void controller.open(),
  };
  return <SessionContext value={value}>{children}</SessionContext>;
}
