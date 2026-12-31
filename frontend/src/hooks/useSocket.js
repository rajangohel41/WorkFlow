import { useEffect, useRef } from "react"
import { io } from "socket.io-client"
import { useQueryClient } from "@tanstack/react-query"
import { useAppStore } from "../store/useAppStore.js"
import { getAuthToken } from "../api/client.js"
import { queryKeys } from "./queryKeys.js"

// Module-level singleton so multiple component mounts don't create duplicate connections
let _socket = null
let _socketOrgId = null
let _socketToken = null
let _socketDisabled = false
let _healthRealtimeChecked = false
let _serverSupportsRealtime = null
const POLL_INTERVAL_MS = 20_000

async function detectServerRealtime() {
  if (_healthRealtimeChecked) return _serverSupportsRealtime
  _healthRealtimeChecked = true
  try {
    const res = await fetch("/api/v1/health", { credentials: "include" })
    if (res.ok) {
      const data = await res.json()
      if (typeof data?.realtime === "boolean") {
        _serverSupportsRealtime = data.realtime
        if (!data.realtime) {
          _socketDisabled = true
        }
        return data.realtime
      }
    }
  } catch {
    // Fall back to direct Socket.IO handshake attempt
  }
  return null
}

function getOrCreateSocket(socketUrl, organizationId, authToken) {
  if (_socketDisabled) {
    return null
  }
  // Reuse an in-flight or connected socket for the same organization and auth token.
  if (
    _socket &&
    _socketOrgId === organizationId &&
    _socketToken === (authToken || null) &&
    _socket.active
  ) {
    return _socket
  }
  // Disconnect stale socket
  if (_socket) {
    _socket.disconnect()
    _socket = null
    _socketOrgId = null
    _socketToken = null
  }
  let hasConnectedOnce = false
  let initialFailures = 0
  const socket = io(socketUrl, {
    withCredentials: true,
    transports: ["websocket", "polling"],
    auth: {
      organizationId,
      ...(authToken ? { token: authToken } : {}),
    },
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
  })
  socket.on("connect", () => {
    hasConnectedOnce = true
    initialFailures = 0
  })
  socket.on("connect_error", () => {
    if (!hasConnectedOnce) {
      initialFailures += 1
      // Serverless hosts (e.g. Vercel Functions) do not run persistent Socket.IO.
      // Stop infinite polling after 2 failed initial handshakes.
      if (initialFailures >= 2) {
        _socketDisabled = true
        socket.disconnect()
      }
    }
  })
  _socket = socket
  _socketOrgId = organizationId
  _socketToken = authToken || null
  return socket
}

export function useSocket() {
  const queryClient = useQueryClient()
  const organizationId = useAppStore((s) => s.organizationId)
  // Track whether this hook instance is the active owner of the socket
  const activeRef = useRef(false)

  useEffect(() => {
    if (!organizationId) return

    let cancelled = false
    let pollTimer = null
    let cleanupSocket = null

    const startPollingFallback = () => {
      if (pollTimer || cancelled) return
      pollTimer = window.setInterval(() => {
        if (typeof document !== "undefined" && document.hidden) return
        queryClient.invalidateQueries({ queryKey: queryKeys.notifications })
        queryClient.invalidateQueries({ queryKey: ["tasks"] })
        queryClient.invalidateQueries({ queryKey: ["projects"] })
        queryClient.invalidateQueries({ queryKey: ["analytics", "dashboard"] })
      }, POLL_INTERVAL_MS)
    }

    const setup = async () => {
      if (import.meta.env.VITE_ENABLE_SOCKETS === "false") {
        startPollingFallback()
        return
      }

      // On Vercel Serverless, /api/v1/health reports realtime: false.
      // Check once in production to avoid any failed /socket.io requests and
      // immediately switch to lightweight visibility-aware background sync.
      if (!import.meta.env.DEV) {
        const supportsRealtime = await detectServerRealtime()
        if (cancelled) return
        if (supportsRealtime === false) {
          startPollingFallback()
          return
        }
      }

      const socketUrl =
        import.meta.env.VITE_SOCKET_URL ||
        (import.meta.env.DEV ? "http://localhost:5000" : "https://workflow-backend-bay.vercel.app")

      const authToken = getAuthToken()
      const socket = getOrCreateSocket(socketUrl, organizationId, authToken)
      if (!socket) {
        startPollingFallback()
        return
      }
      activeRef.current = true

      const onConnect = () => {
        // Re-join org room on every (re)connect
        socket.emit("joinOrganization", organizationId)
      }

      const onFallbackCheck = () => {
        if (_socketDisabled) {
          startPollingFallback()
        }
      }

      const invalidateTasks = () => {
        queryClient.invalidateQueries({ queryKey: ["tasks"] })
        queryClient.invalidateQueries({ queryKey: ["task"] })
        queryClient.invalidateQueries({ queryKey: ["projects"] })
        queryClient.invalidateQueries({ queryKey: ["analytics", "dashboard"] })
        queryClient.invalidateQueries({ queryKey: ["analytics", "overview"] })
      }

      const invalidateComments = () => {
        queryClient.invalidateQueries({ queryKey: ["task"] })
        queryClient.invalidateQueries({ queryKey: ["tasks"] })
      }

      const invalidateAll = () => {
        queryClient.invalidateQueries({ queryKey: ["tasks"] })
        queryClient.invalidateQueries({ queryKey: ["task"] })
        queryClient.invalidateQueries({ queryKey: ["projects"] })
        queryClient.invalidateQueries({ queryKey: ["project-activity"] })
        queryClient.invalidateQueries({ queryKey: ["milestones"] })
        queryClient.invalidateQueries({ queryKey: queryKeys.notifications })
        queryClient.invalidateQueries({ queryKey: ["analytics", "dashboard"] })
      }

      const invalidateMembers = () => {
        queryClient.invalidateQueries({ queryKey: queryKeys.members })
        queryClient.invalidateQueries({ queryKey: queryKeys.invitations })
        queryClient.invalidateQueries({ queryKey: queryKeys.notifications })
        queryClient.invalidateQueries({ queryKey: queryKeys.organizations })
        queryClient.invalidateQueries({ queryKey: ["analytics", "dashboard"] })
      }

      const invalidateNotifications = () => {
        queryClient.invalidateQueries({ queryKey: queryKeys.notifications })
        queryClient.invalidateQueries({ queryKey: queryKeys.invitations })
        queryClient.invalidateQueries({ queryKey: queryKeys.members })
      }

      const invalidateActivities = (event) => {
        queryClient.invalidateQueries({ queryKey: ["analytics", "dashboard"] })
        queryClient.invalidateQueries({ queryKey: ["projects"] })
        queryClient.invalidateQueries({
          queryKey: event?.projectId
            ? queryKeys.projectActivity(event.projectId)
            : ["project-activity"],
        })
      }

      const eventHandlers = [
        ["task.created", invalidateTasks],
        ["task.updated", invalidateTasks],
        ["task.deleted", invalidateTasks],
        ["task.assigned", invalidateTasks],
        ["comment.created", invalidateComments],
        ["comment.updated", invalidateComments],
        ["comment.deleted", invalidateComments],
        ["project.updated", invalidateAll],
        ["notification.created", invalidateNotifications],
        ["notification.read", invalidateNotifications],
        ["member.added", invalidateMembers],
        ["member.updated", invalidateMembers],
        ["member.removed", invalidateMembers],
        ["invitation.created", invalidateMembers],
        ["invitation.accepted", invalidateMembers],
        ["activity.created", invalidateActivities],
      ]

      // Register listeners
      socket.on("connect", onConnect)
      socket.on("connect_error", onFallbackCheck)
      for (const [ev, fn] of eventHandlers) {
        socket.on(ev, fn)
      }

      // If socket is already connected, join org room immediately
      if (socket.connected) {
        socket.emit("joinOrganization", organizationId)
      }

      cleanupSocket = () => {
        socket.off("connect", onConnect)
        socket.off("connect_error", onFallbackCheck)
        for (const [ev, fn] of eventHandlers) {
          socket.off(ev, fn)
        }
        activeRef.current = false
      }
    }

    setup()

    return () => {
      cancelled = true
      if (pollTimer) {
        window.clearInterval(pollTimer)
        pollTimer = null
      }
      if (cleanupSocket) cleanupSocket()
    }
  }, [organizationId, queryClient])
}


// Call this on logout to cleanly shut down the singleton socket
export function disconnectSocket() {
  if (_socket) {
    _socket.disconnect()
    _socket = null
    _socketOrgId = null
    _socketToken = null
  }
  _socketDisabled = false
  _healthRealtimeChecked = false
  _serverSupportsRealtime = null
}
