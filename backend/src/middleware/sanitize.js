function sanitizeInPlace(obj) {
  if (!obj || typeof obj !== "object") return
  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i++) {
      if (obj[i] && typeof obj[i] === "object") {
        sanitizeInPlace(obj[i])
      }
    }
    return
  }
  for (const key of Object.keys(obj)) {
    if (key.startsWith("$") || key.includes(".")) {
      delete obj[key]
    } else if (obj[key] && typeof obj[key] === "object") {
      sanitizeInPlace(obj[key])
    }
  }
}

export function sanitizeMiddleware(req, _res, next) {
  if (req.body && typeof req.body === "object") {
    sanitizeInPlace(req.body)
  } else if (req.body === undefined) {
    req.body = {}
  }
  if (req.query && typeof req.query === "object") {
    const cleanQuery = { ...req.query }
    sanitizeInPlace(cleanQuery)
    Object.defineProperty(req, "query", {
      value: cleanQuery,
      writable: true,
      configurable: true,
      enumerable: true,
    })
  }
  if (req.params && typeof req.params === "object") {
    sanitizeInPlace(req.params)
  }
  next()
}
