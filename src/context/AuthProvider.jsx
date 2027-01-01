import { useCallback, useEffect, useRef, useState } from "react";
import { authClient, onSessionLost } from "@/lib/auth-client";
import { queryClient } from "@/lib/query-client";
import { AuthContext } from "./auth-context";

export default function AuthProvider({ children }) {
  const [state, setState] = useState({ status: "loading", user: null });
  const revision = useRef(0);
  const currentUserId = useRef(null);
  const channel = useRef(null);

  const apply = useCallback((status, user = null, notice = "", cartMerge = null) => {
    const nextUserId = user?.id ?? null;
    // Drop cached queries whenever the session ends or switches accounts, so private data never leaks across users.
    if (status === "anonymous" || (currentUserId.current && currentUserId.current !== nextUserId)) {
      queryClient.clear();
    }
    currentUserId.current = nextUserId;
    setState({ status, user, notice, cartMerge });
  }, []);

  const restore = useCallback(async () => {
    const started = ++revision.current;
    try {
      const { user } = await authClient.read();
      if (started === revision.current) apply("authenticated", user);
    } catch (error) {
      if (started === revision.current) apply(error.status === 401 ? "anonymous" : "unavailable");
    }
  }, [apply]);

  useEffect(() => {
    const unsubscribe = onSessionLost(() => {
      revision.current += 1;
      const hadUser = Boolean(currentUserId.current);
      currentUserId.current = null;
      queryClient.clear();
      // `expired` separates a session that ended from a visitor who never signed in.
      setState({ status: "anonymous", user: null, expired: hadUser, notice: hadUser ? "Your session has ended. Sign in again to continue." : "" });
    });
    const browserChannel = typeof BroadcastChannel === "function" ? new BroadcastChannel("foodbox-account") : null;
    channel.current = browserChannel;
    browserChannel?.addEventListener("message", restore);
    let active = true;
    queueMicrotask(() => {
      if (active) void restore();
    });
    return () => {
      active = false;
      revision.current += 1;
      unsubscribe();
      browserChannel?.close();
      channel.current = null;
    };
  }, [apply, restore]);

  function updateLocal(status, user, notice, cartMerge) {
    revision.current += 1;
    apply(status, user, notice, cartMerge);
    channel.current?.postMessage("session-changed");
  }

  async function login(credentials) {
    const { user, cartMerge } = await authClient.login(credentials);
    updateLocal("authenticated", user, "", cartMerge);
    return user;
  }

  async function updateProfile(changes) {
    const { user } = await authClient.updateProfile(changes);
    updateLocal("authenticated", user);
    return user;
  }

  async function signOut(action) {
    const result = await action();
    updateLocal("anonymous", null, result.message);
    return result;
  }

  return (
    <AuthContext.Provider value={{
      ...state, login, restore, updateProfile,
      logout: () => signOut(authClient.logout),
      logoutAll: () => signOut(authClient.logoutAll),
      changePassword: (data) => signOut(() => authClient.changePassword(data)),
    }}>
      {children}
    </AuthContext.Provider>
  );
}
