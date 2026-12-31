import { useEffect, lazy, Suspense } from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  setOrganizationId,
  setUnauthorizedHandler,
  setAuthToken,
} from "../api/client.js";
import { useAppStore } from "../store/useAppStore.js";
import { useMe } from "../hooks/useWorkflowQueries.js";
import { disconnectSocket } from "../hooks/useSocket.js";
import { queryKeys } from "../hooks/queryKeys.js";

const ErrorPage = lazy(() => import("../pages/ErrorPage.jsx"));

export function AuthProvider({ children }) {
  const clearAuth = useAppStore((s) => s.clearAuth);
  const queryClient = useQueryClient();

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setAuthToken(null);
      setOrganizationId(null);
      disconnectSocket();
      clearAuth();
      // Remove protected workspace caches without wiping queryKeys.me in-flight
      // (calling queryClient.clear() during an active /auth/me 401 resets useMe
      // back to isLoading: true and causes an infinite 401 -> refresh -> clear loop)
      queryClient.removeQueries({
        predicate: (query) =>
          !(
            query.queryKey[0] === queryKeys.me[0] &&
            query.queryKey[1] === queryKeys.me[1]
          ),
      });
    });
  }, [clearAuth, queryClient]);

  return children;
}

export function ProtectedRoute() {
  const { data, isLoading, isError, error, refetch } = useMe();
  const location = useLocation();
  const organizationId = useAppStore((state) => state.organizationId);

  useEffect(() => {
    if (!data?.user) return;
    const store = useAppStore.getState();
    if (store.user?.id !== data.user.id) {
      store.setAuth(data.user);
    }
    const currentOrgId = store.organizationId;
    const activeOrg =
      data.organizations?.find((o) => o.id === currentOrgId) ||
      data.organizations?.[0];
    if (
      activeOrg &&
      (store.organizationId !== activeOrg.id ||
        store.organization?.id !== activeOrg.id)
    ) {
      setOrganizationId(activeOrg.id);
      store.setOrganization(activeOrg);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const activeOrganization =
    data?.organizations?.find(
      (organization) => organization.id === organizationId,
    ) || data?.organizations?.[0];
  const organizationReady =
    !data?.organizations?.length || organizationId === activeOrganization?.id;

  if (isLoading || !organizationReady) {
    return (
      <div className="auth-loading">
        <p>Loading workspace…</p>
      </div>
    );
  }

  if (isError) {
    if (error?.status === 401) {
      return (
        <Navigate to="/login" replace state={{ from: location.pathname }} />
      );
    }
    const isOffline =
      typeof navigator !== "undefined" && navigator.onLine === false;
    const isServerUnavailable =
      !isOffline &&
      typeof error?.status === "number" &&
      error.status >= 500;
    return (
      <Suspense fallback={<div className="auth-loading"><p>Loading…</p></div>}>
        <ErrorPage
          type={isServerUnavailable ? "503" : "network"}
          onRetry={() => refetch()}
        />
      </Suspense>
    );
  }

  if (!data?.user) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }

  if (data.organizations?.length === 0 && location.pathname !== "/onboarding") {
    return <Navigate to="/onboarding" replace />;
  }

  if (data.organizations?.length > 0 && location.pathname === "/onboarding") {
    return <Navigate to="/dashboard" replace />;
  }

  return <Outlet />;
}

export function GuestRoute() {
  const { data, isLoading } = useMe();
  if (isLoading) {
    return (
      <div className="auth-loading">
        <p>Loading…</p>
      </div>
    );
  }
  if (data?.user) {
    if (!data.organizations?.length) {
      return <Navigate to="/onboarding" replace />;
    }
    return <Navigate to="/dashboard" replace />;
  }
  return <Outlet />;
}
