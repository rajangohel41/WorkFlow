import { Router } from "express"
import mongoose from "mongoose"
import { CalendarEvent } from "../models/CalendarEvent.js"
import { Task } from "../models/Task.js"
import { Project } from "../models/Project.js"
import { requireAuth, requireOrganization, requireRole } from "../middleware/auth.js"
import { serializeEvent } from "../services/serializers.js"

const router = Router()

router.use(requireAuth, requireOrganization)

router.get("/", async (req, res, next) => {
  try {
    const [events, tasks] = await Promise.all([
      CalendarEvent.find({ organizationId: req.organization._id })
        .sort({ day: 1 })
        .limit(500)
        .lean(),
      Task.find({
        organizationId: req.organization._id,
        dueDate: { $exists: true, $ne: null },
      })
        .select("displayId title dueDate projectId")
        .sort({ dueDate: 1 })
        .limit(200)
        .lean(),
    ])
    const projectIds = tasks.map((t) => t.projectId).filter(Boolean)
    const projects = projectIds.length
      ? await Project.find({
          organizationId: req.organization._id,
          _id: { $in: projectIds },
        })
          .select("slug")
          .lean()
      : []
    const projectMap = Object.fromEntries(
      projects.map((p) => [p._id.toString(), p]),
    )
    const taskEvents = tasks.map((task) => {
      const due = new Date(task.dueDate)
      return {
        id: `task-${task._id}`,
        day: due.getUTCDate(),
        month: due.getUTCMonth() + 1,
        year: due.getUTCFullYear(),
        title: `${task.displayId}: ${task.title}`,
        time: "",
        color: "blue",
        taskId: task.displayId,
        projectSlug: projectMap[task.projectId.toString()]?.slug,
      }
    })
    res.json({
      events: [...events.map(serializeEvent), ...taskEvents],
    })
  } catch (error) {
    next(error)
  }
})

router.post("/", requireRole("Owner", "Admin", "Manager", "Member"), async (req, res, next) => {
  try {
    const { title, day, month, year, time, projectSlug } = req.body || {}
    if (typeof title !== "string" || !title.trim() || title.trim().length > 200) {
      return res.status(422).json({ message: "Event title is required (max 200 chars)" })
    }
    const parsedDay = Number(day)
    if (!Number.isInteger(parsedDay) || parsedDay < 1 || parsedDay > 31) {
      return res.status(422).json({ message: "Day must be an integer between 1 and 31" })
    }
    let parsedMonth
    if (month !== undefined && month !== null && month !== "") {
      parsedMonth = Number(month)
      if (!Number.isInteger(parsedMonth) || parsedMonth < 1 || parsedMonth > 12) {
        return res.status(422).json({ message: "Month must be an integer between 1 and 12" })
      }
    }
    let parsedYear
    if (year !== undefined && year !== null && year !== "") {
      parsedYear = Number(year)
      if (!Number.isInteger(parsedYear) || parsedYear < 2000 || parsedYear > 2100) {
        return res.status(422).json({ message: "Year must be between 2000 and 2100" })
      }
    }
    let projectId
    if (projectSlug) {
      const project = await Project.findOne({
        organizationId: req.organization._id,
        slug: String(projectSlug),
      })
      if (!project) {
        return res.status(404).json({ message: "Project not found" })
      }
      projectId = project._id
    }
    const event = await CalendarEvent.create({
      organizationId: req.organization._id,
      title: title.trim(),
      day: parsedDay,
      ...(parsedMonth !== undefined ? { month: parsedMonth } : {}),
      ...(parsedYear !== undefined ? { year: parsedYear } : {}),
      time: typeof time === "string" ? time.trim().slice(0, 40) : "",
      projectId,
      createdBy: req.user._id,
    })
    res.status(201).json(serializeEvent(event))
  } catch (error) {
    next(error)
  }
})

router.delete("/:id", requireRole("Owner", "Admin", "Manager"), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: "Invalid event ID" })
    }
    const result = await CalendarEvent.deleteOne({
      _id: req.params.id,
      organizationId: req.organization._id,
    })
    if (result.deletedCount === 0) {
      return res.status(404).json({ message: "Event not found" })
    }
    res.json({ success: true })
  } catch (error) {
    next(error)
  }
})

export default router
