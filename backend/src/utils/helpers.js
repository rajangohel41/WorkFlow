export function slugify(value) {
  if (typeof value !== "string") return ""
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
}

export function isStrongPassword(password) {
  return typeof password === "string" && /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/.test(password)
}

export function initials(name = "") {
  if (typeof name !== "string") return ""
  return name
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => Array.from(part)[0]?.toUpperCase() || "")
    .join("")
    .slice(0, 2)
}

const palette = ["#6366F1", "#0EA5E9", "#22C55E", "#F59E0B", "#EF4444", "#8B5CF6"]

export function colorForId(id) {
  const str = String(id)
  let hash = 0
  for (let i = 0; i < str.length; i += 1) hash = (hash + str.charCodeAt(i)) % palette.length
  return palette[hash]
}

export function formatDue(date) {
  if (!date) return "Not set"
  const d = new Date(date)
  if (Number.isNaN(d.getTime())) return "Not set"
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(d)
}

export function formatRelative(date) {
  const ts = new Date(date).getTime()
  if (Number.isNaN(ts)) return ""
  const diff = Math.max(0, Date.now() - ts)
  const minutes = Math.floor(diff / 60000)
  if (minutes < 1) return "Just now"
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} hr ago`
  const days = Math.floor(hours / 24)
  if (days === 1) return "Yesterday"
  return `${days}d ago`
}

export function canManageOrg(role) {
  return ["Owner", "Admin"].includes(role)
}

export function canManageProjects(role) {
  return ["Owner", "Admin", "Manager"].includes(role)
}

export function canWriteTasks(role) {
  return ["Owner", "Admin", "Manager", "Member"].includes(role)
}
