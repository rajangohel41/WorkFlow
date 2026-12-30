import { Router } from "express"
import { requireAuth } from "../middleware/auth.js"
import { serializeUser } from "../services/serializers.js"

const router = Router()

router.use(requireAuth)

router.get("/profile", async (req, res) => {
  res.json({ user: serializeUser(req.user) })
})

function isSafeAvatarUrl(url) {
  if (url === "") return true
  if (typeof url !== "string") return false
  try {
    const parsed = new URL(url)
    return parsed.protocol === "https:" || parsed.protocol === "http:"
  } catch {
    return false
  }
}

router.patch("/profile", async (req, res, next) => {
  try {
    const { name, title, avatarUrl } = req.body || {}
    if (name !== undefined) {
      if (typeof name !== "string" || !name.trim() || name.trim().length > 100) {
        return res.status(422).json({ message: "Name must be between 1 and 100 characters" })
      }
      req.user.name = name.trim()
    }
    if (title !== undefined) {
      if (typeof title !== "string" || title.length > 100) {
        return res.status(422).json({ message: "Title must be a string up to 100 characters" })
      }
      req.user.title = title.trim()
    }
    if (avatarUrl !== undefined) {
      if (typeof avatarUrl !== "string" || avatarUrl.length > 2048 || !isSafeAvatarUrl(avatarUrl.trim())) {
        return res.status(422).json({ message: "Avatar URL must be a valid http(s) URL" })
      }
      req.user.avatarUrl = avatarUrl.trim()
    }
    await req.user.save()
    res.json({ user: serializeUser(req.user) })
  } catch (error) {
    next(error)
  }
})

router.patch("/preferences", async (req, res, next) => {
  try {
    const allowed = ["assignments", "mentions", "projectUpdates"]
    if (!req.user.preferences) req.user.preferences = {}
    for (const key of allowed) {
      if (req.body?.[key] !== undefined) {
        if (typeof req.body[key] !== "boolean") {
          return res.status(422).json({ message: `${key} preference must be a boolean` })
        }
        req.user.preferences[key] = req.body[key]
      }
    }
    await req.user.save()
    res.json({ preferences: req.user.preferences })
  } catch (error) {
    next(error)
  }
})

export default router
