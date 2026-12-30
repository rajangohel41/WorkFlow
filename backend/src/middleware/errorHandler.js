const DB_UNAVAILABLE_ERROR_NAMES = new Set([
  "MongooseServerSelectionError",
  "MongoNetworkError",
  "MongoNetworkTimeoutError",
  "MongoNotConnectedError",
  "MongoTopologyClosedError",
])

export function errorHandler(err, _req, res, next) {
  if (res.headersSent) {
    return next(err)
  }
  if (DB_UNAVAILABLE_ERROR_NAMES.has(err?.name)) {
    if (process.env.NODE_ENV !== "test") {
      console.error("[DB] Database connection error:", err.name)
    }
    return res.status(503).json({
      message: "Service temporarily unavailable. Please try again shortly.",
      code: "DB_UNAVAILABLE",
    })
  }
  if (err?.name === "ValidationError") {
    return res.status(422).json({ message: err.message })
  }
  if (err?.name === "CastError" || err?.name === "BSONError") {
    return res.status(400).json({ message: "Invalid resource identifier" })
  }
  if (err?.code === 11000) {
    return res.status(409).json({ message: "Resource already exists" })
  }
  if (err?.name === "MulterError" || (err?.status === 400 && err?.message?.includes("is not allowed"))) {
    return res.status(400).json({ message: err.message })
  }
  if (process.env.NODE_ENV !== "test") {
    console.error(err)
  }
  const status = err.status || err.statusCode || 500
  const message =
    status === 500 && process.env.NODE_ENV === "production"
      ? "Internal server error"
      : err.message || "Internal server error"
  res.status(status).json({ message })
}
