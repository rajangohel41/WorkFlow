import { Router } from "express"
import mongoose from "mongoose"
import { Notification } from "../models/Notification.js"
import { OrganizationMember } from "../models/Organization.js"
import { requireAuth } from "../middleware/auth.js"
import { serializeNotification } from "../services/serializers.js"
import { emitUserEvent } from "../services/notify.js"

const router = Router()

router.use(requireAuth)

async function resolveOrgFilter(req, res) {
  const rawOrgId = req.headers["x-organization-id"] || req.cookies?.organizationId
  if (!rawOrgId || rawOrgId === "null") {
    return { filter: { userId: req.user._id }, ok: true }
  }
  if (!mongoose.isValidObjectId(rawOrgId)) {
    res.status(400).json({ message: "Invalid organization ID format" })
    return { ok: false }
  }
  const isMember = await OrganizationMember.exists({
    organizationId: rawOrgId,
    userId: req.user._id,
    status: "Active",
  })
  if (!isMember) {
    res.status(403).json({ message: "Not a member of this organization" })
    return { ok: false }
  }
  return {
    filter: {
      userId: req.user._id,
      $or: [{ organizationId: rawOrgId }, { entityType: "invitation" }],
    },
    ok: true,
  }
}

router.get("/", async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1)
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 50))
    const skip = (page - 1) * limit

    const resolved = await resolveOrgFilter(req, res)
    if (!resolved.ok) return
    const { filter } = resolved

    const [notifications, total, unreadCount] = await Promise.all([
      Notification.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Notification.countDocuments(filter),
      Notification.countDocuments({ ...filter, unread: true }),
    ])

    res.json({
      notifications: notifications.map(serializeNotification),
      unreadCount,
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit) || 1,
    })
  } catch (error) {
    next(error)
  }
})

router.patch("/:id/read", async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: "Invalid notification ID" })
    }
    const resolved = await resolveOrgFilter(req, res)
    if (!resolved.ok) return
    const { filter } = resolved

    const notification = await Notification.findOne({
      _id: req.params.id,
      ...filter,
    })
    if (!notification) return res.status(404).json({ message: "Not found" })
    notification.unread = req.body.unread ?? false
    await notification.save()

    const unreadCount = await Notification.countDocuments({
      ...filter,
      unread: true,
    })

    const io = req.app.get("io")
    emitUserEvent(io, req.user._id.toString(), "notification.read", {
      id: notification._id.toString(),
      unread: notification.unread,
      unreadCount,
    })

    res.json(serializeNotification(notification))
  } catch (error) {
    next(error)
  }
})

router.post("/read-all", async (req, res, next) => {
  try {
    const resolved = await resolveOrgFilter(req, res)
    if (!resolved.ok) return
    const filter = {
      ...resolved.filter,
      unread: true,
    }
    await Notification.updateMany(
      filter,
      { unread: false },
    )

    const io = req.app.get("io")
    emitUserEvent(io, req.user._id.toString(), "notification.read", {
      all: true,
      unreadCount: 0,
    })

    res.json({ success: true, unreadCount: 0 })
  } catch (error) {
    next(error)
  }
})

export default router
