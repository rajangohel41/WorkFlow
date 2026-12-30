/**
 * Validate URL before using in href or window.open to prevent javascript:/data: XSS.
 * Permits relative paths (not protocol-relative "//") and http:/https: absolute URLs.
 */
export function safeUrl(rawUrl) {
  if (typeof rawUrl !== "string") return "#"
  const trimmed = rawUrl.trim()
  if (!trimmed) return "#"
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return trimmed
  }
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.href
    }
  } catch {
    return "#"
  }
  return "#"
}

/**
 * Ensure post-login redirect paths are strictly same-origin relative paths.
 */
export function safeRedirectPath(rawPath, fallback = "/dashboard") {
  if (
    typeof rawPath === "string" &&
    rawPath.startsWith("/") &&
    !rawPath.startsWith("//") &&
    !rawPath.startsWith("/\\")
  ) {
    return rawPath
  }
  return fallback
}
