import assert from "node:assert/strict"
import { createServer } from "node:http"
import jwt from "jsonwebtoken"
import mongoose from "mongoose"
import { app } from "../src/app.js"
import { connectDb } from "../src/db/connect.js"
import { env } from "../src/config/env.js"
import { User } from "../src/models/User.js"
import { Organization, OrganizationMember, Invitation } from "../src/models/Organization.js"
import { Project } from "../src/models/Project.js"
import { Task } from "../src/models/Task.js"
import { Comment } from "../src/models/Comment.js"
import { Notification } from "../src/models/Notification.js"
import { CalendarEvent } from "../src/models/CalendarEvent.js"
import { canWriteTasks, formatRelative, slugify, initials } from "../src/utils/helpers.js"
import { sanitizeMiddleware } from "../src/middleware/sanitize.js"
import { verifyGoogleIdToken } from "../src/services/googleAuth.js"
import { errorHandler } from "../src/middleware/errorHandler.js"

const TEST_PORT = Number(process.env.WORKFLOW_TEST_PORT || 5109)
const API_BASE = `http://127.0.0.1:${TEST_PORT}/api/v1`
let server = null

async function request(path, options = {}) {
  const headers = { ...options.headers }
  if (options.body !== undefined && !("Content-Type" in headers)) {
    headers["Content-Type"] = "application/json"
  }
  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  })
  const text = await response.text()
  let data = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = text
  }
  return { status: response.status, headers: response.headers, data }
}

async function runUnitChecks() {
  console.log("[UNIT] Checking helpers, sanitizeMiddleware, and googleAuth hardening...")
  assert.equal(canWriteTasks(undefined), false)
  assert.equal(canWriteTasks(null), false)
  assert.equal(canWriteTasks("Viewer"), false)
  assert.equal(canWriteTasks("Member"), true)
  assert.equal(canWriteTasks("Owner"), true)

  assert.equal(slugify(null), "")
  assert.equal(slugify(undefined), "")
  assert.equal(initials(""), "")
  assert.equal(formatRelative(new Date(Date.now() + 60_000)), "Just now")
  assert.equal(formatRelative(new Date(Date.now() - 25 * 3600_000)), "Yesterday")
  assert.equal(formatRelative(new Date(Date.now() - 5 * 24 * 3600_000)), "5d ago")

  // Express 5 getter-only req.query + undefined req.body sanitization
  const req = { params: { id: "ok", $gt: "bad" } }
  Object.defineProperty(req, "query", {
    get: () => ({ search: "hello", $ne: "injected", "a.b": "dot" }),
    configurable: true,
    enumerable: true,
  })
  sanitizeMiddleware(req, {}, () => {})
  assert.deepEqual(req.body, {})
  assert.equal(req.query.search, "hello")
  assert.equal(Object.hasOwn(req.query, "$ne"), false)
  assert.equal(Object.hasOwn(req.query, "a.b"), false)
  assert.equal(Object.hasOwn(req.params, "$gt"), false)

  // googleAuth: reject unverified email and reject mock token outside NODE_ENV=test
  const unverifiedMock = `mock-google-token-${Buffer.from(
    JSON.stringify({
      sub: "sub-unverified",
      email: "unverified@example.com",
    }),
  ).toString("base64")}`
  await assert.rejects(() => verifyGoogleIdToken(unverifiedMock), /verified/i)

  const prevEnv = process.env.NODE_ENV
  try {
    process.env.NODE_ENV = "development"
    await assert.rejects(() => verifyGoogleIdToken(unverifiedMock))
  } finally {
    process.env.NODE_ENV = prevEnv
  }

  // errorHandler: DB outage maps to 503 DB_UNAVAILABLE without leaking host/URI/IP
  let capturedStatus = null
  let capturedBody = null
  const mockRes = {
    headersSent: false,
    status(code) {
      capturedStatus = code
      return this
    },
    json(body) {
      capturedBody = body
      return this
    },
  }
  const dbErr = new Error("Could not connect to mongodb+srv://secret@cluster0.example.net from 1.2.3.4")
  dbErr.name = "MongooseServerSelectionError"
  errorHandler(dbErr, {}, mockRes, () => {})
  assert.equal(capturedStatus, 503)
  assert.equal(capturedBody.code, "DB_UNAVAILABLE")
  assert.equal(JSON.stringify(capturedBody).includes("cluster0"), false)
  assert.equal(JSON.stringify(capturedBody).includes("secret"), false)
  console.log("  [PASS] Unit checks passed")
}

async function run() {
  await runUnitChecks()

  await connectDb()
  server = createServer(app)
  await new Promise((resolve) => server.listen(TEST_PORT, resolve))

  console.log("\n==================================================")
  console.log("=== ALPHA AUDIT REGRESSION TEST SUITE ===")
  console.log("==================================================\n")

  const unique = Date.now()
  const ownerEmail = `alpha_owner_${unique}@workflow.test`
  const viewerEmail = `alpha_viewer_${unique}@workflow.test`
  const outsiderEmail = `alpha_outsider_${unique}@workflow.test`
  const password = "ValidPassword123!"
  const createdUserIds = []
  const createdOrgIds = []

  try {
    const ownerReg = await request("/auth/register", {
      method: "POST",
      body: JSON.stringify({ name: "Alpha Owner", email: ownerEmail, password }),
    })
    assert.equal(ownerReg.status, 201)
    const ownerToken = ownerReg.data.accessToken
    const ownerUser = ownerReg.data.user
    const orgA = ownerReg.data.organization
    createdUserIds.push(ownerUser.id)
    createdOrgIds.push(orgA.id)

    const viewerReg = await request("/auth/register", {
      method: "POST",
      body: JSON.stringify({ name: "Alpha Viewer", email: viewerEmail, password }),
    })
    assert.equal(viewerReg.status, 201)
    const viewerToken = viewerReg.data.accessToken
    const viewerUser = viewerReg.data.user
    createdUserIds.push(viewerUser.id)
    createdOrgIds.push(viewerReg.data.organization.id)

    const outsiderReg = await request("/auth/register", {
      method: "POST",
      body: JSON.stringify({ name: "Alpha Outsider", email: outsiderEmail, password }),
    })
    assert.equal(outsiderReg.status, 201)
    const outsiderUser = outsiderReg.data.user
    createdUserIds.push(outsiderUser.id)
    createdOrgIds.push(outsiderReg.data.organization.id)

    await OrganizationMember.create({
      organizationId: orgA.id,
      userId: viewerUser.id,
      role: "Viewer",
      status: "Active",
    })

    const ownerHeaders = {
      Authorization: `Bearer ${ownerToken}`,
      "X-Organization-Id": orgA.id,
    }
    const viewerHeaders = {
      Authorization: `Bearer ${viewerToken}`,
      "X-Organization-Id": orgA.id,
    }

    // 1. tokenVersion fail-closed + refresh token type check
    console.log("[TEST 1] Fail-closed tokenVersion and refresh token type enforcement")
    const tokenWithoutVersion = jwt.sign({ sub: ownerUser.id }, env.jwtAccessSecret, { expiresIn: "5m" })
    const noVersionRes = await request("/auth/me", {
      headers: { Authorization: `Bearer ${tokenWithoutVersion}` },
    })
    assert.equal(noVersionRes.status, 401, "Access token without v claim must be rejected")

    const refreshWithoutType = jwt.sign({ sub: ownerUser.id, v: 0 }, env.jwtRefreshSecret, { expiresIn: "5m" })
    const noTypeRes = await request("/auth/refresh", {
      method: "POST",
      body: JSON.stringify({ refreshToken: refreshWithoutType }),
    })
    assert.equal(noTypeRes.status, 401, "Refresh token without type=refresh must be rejected")

    const refreshWithoutV = jwt.sign({ sub: ownerUser.id, type: "refresh" }, env.jwtRefreshSecret, { expiresIn: "5m" })
    const noVRefreshRes = await request("/auth/refresh", {
      method: "POST",
      body: JSON.stringify({ refreshToken: refreshWithoutV }),
    })
    assert.equal(noVRefreshRes.status, 401, "Refresh token without v claim must be rejected")
    console.log("  [PASS] 1")

    // 2. Plan mass assignment blocked
    console.log("[TEST 2] PATCH /organizations/current ignores plan mass assignment")
    const origPlan = orgA.plan || "Free"
    const patchOrgRes = await request("/organizations/current", {
      method: "PATCH",
      headers: ownerHeaders,
      body: JSON.stringify({ name: "Alpha Workspace Renamed", plan: "Enterprise" }),
    })
    assert.equal(patchOrgRes.status, 200)
    assert.equal(patchOrgRes.data.name, "Alpha Workspace Renamed")
    assert.equal(patchOrgRes.data.plan, origPlan, "plan must not be writable via PATCH /current")
    console.log("  [PASS] 2")

    // 3. Forced cross-tenant immediate enrollment rejected + invitation token omitted for Viewers
    console.log("[TEST 3] Invitation immediate enrollment blocked & Viewer cannot read invite tokens")
    const immediateRes = await request("/organizations/invitations", {
      method: "POST",
      headers: ownerHeaders,
      body: JSON.stringify({ email: outsiderEmail, role: "Member", immediate: true }),
    })
    assert.equal(immediateRes.status, 400, "immediate: true must be rejected")
    const outsiderInOrg = await OrganizationMember.exists({
      organizationId: orgA.id,
      userId: outsiderUser.id,
      status: "Active",
    })
    assert.equal(Boolean(outsiderInOrg), false, "Outsider must not be added without consent")

    const inviteRes = await request("/organizations/invitations", {
      method: "POST",
      headers: ownerHeaders,
      body: JSON.stringify({ email: `pending_${unique}@workflow.test`, role: "Member" }),
    })
    assert.equal(inviteRes.status, 201)

    const ownerMembersRes = await request("/organizations/members", { headers: ownerHeaders })
    assert.equal(ownerMembersRes.status, 200)
    const ownerPending = ownerMembersRes.data.members.find((m) => m.isInvitation)
    assert.ok(ownerPending?.invitationToken, "Owner should receive invitationToken for resend/revoke")

    const viewerMembersRes = await request("/organizations/members", { headers: viewerHeaders })
    assert.equal(viewerMembersRes.status, 200)
    const viewerPending = viewerMembersRes.data.members.find((m) => m.isInvitation)
    assert.ok(viewerPending, "Viewer still sees pending invite row")
    assert.equal(viewerPending.invitationToken, undefined, "Viewer must NOT receive invitationToken")
    console.log("  [PASS] 3")

    // 4. Create project + task, verify nonexistent projectId filter returns empty
    console.log("[TEST 4] GET /tasks?projectId=nonexistent returns empty list")
    const projRes = await request("/projects", {
      method: "POST",
      headers: ownerHeaders,
      body: JSON.stringify({ name: "Alpha Project" }),
    })
    assert.equal(projRes.status, 201)
    const project = projRes.data

    const taskRes = await request("/tasks", {
      method: "POST",
      headers: ownerHeaders,
      body: JSON.stringify({
        title: "Alpha Task",
        projectId: project.id,
        assigneeId: ownerUser.id,
      }),
    })
    assert.equal(taskRes.status, 201)
    const task = taskRes.data

    const missingProjTasks = await request("/tasks?projectId=does-not-exist-slug", {
      headers: ownerHeaders,
    })
    assert.equal(missingProjTasks.status, 200)
    assert.equal(missingProjTasks.data.total, 0)
    assert.deepEqual(missingProjTasks.data.tasks, [])
    console.log("  [PASS] 4")

    // 5. Task runValidators + quoted If-Match ETag
    console.log("[TEST 5] Task runValidators rejects invalid priority & quoted If-Match works")
    const invalidPriorityRes = await request(`/tasks/${task.id}`, {
      method: "PATCH",
      headers: ownerHeaders,
      body: JSON.stringify({ priority: "INVALID_ENUM" }),
    })
    assert.equal(invalidPriorityRes.status, 422, "Invalid enum must fail runValidators with 422")

    const etagRes = await request(`/tasks/${task.id}`, {
      method: "PATCH",
      headers: { ...ownerHeaders, "If-Match": '"1"' },
      body: JSON.stringify({ title: "Alpha Task Updated" }),
    })
    assert.equal(etagRes.status, 200)
    assert.equal(etagRes.data.version, 2)

    const staleEtagRes = await request(`/tasks/${task.id}`, {
      method: "PATCH",
      headers: { ...ownerHeaders, "If-Match": '"1"' },
      body: JSON.stringify({ title: "Stale Write" }),
    })
    assert.equal(staleEtagRes.status, 409)
    console.log("  [PASS] 5")

    // 6. Bodyless PATCH /notifications/:id/read + non-boolean unread validation
    console.log("[TEST 6] Notification read handles missing body & validates boolean")
    const notif = await Notification.create({
      organizationId: orgA.id,
      userId: ownerUser.id,
      recipientId: ownerUser.id,
      title: "Test Notification",
      meta: "Meta",
      message: "Message",
      unread: true,
    })
    const bodylessRead = await request(`/notifications/${notif._id}/read`, {
      method: "PATCH",
      headers: ownerHeaders,
    })
    assert.equal(bodylessRead.status, 200)
    assert.equal(bodylessRead.data.unread, false)

    const badUnread = await request(`/notifications/${notif._id}/read`, {
      method: "PATCH",
      headers: ownerHeaders,
      body: JSON.stringify({ unread: "yes" }),
    })
    assert.equal(badUnread.status, 422)
    console.log("  [PASS] 6")

    // 7. Viewer cannot delete comments or attachments
    console.log("[TEST 7] Viewer RBAC blocks comment/attachment delete")
    const commentRes = await request(`/tasks/${task.id}/comments`, {
      method: "POST",
      headers: ownerHeaders,
      body: JSON.stringify({ text: "Owner comment" }),
    })
    assert.equal(commentRes.status, 201)
    const commentId = commentRes.data.commentsList[0].id
    const viewerDelComment = await request(`/tasks/${task.id}/comments/${commentId}`, {
      method: "DELETE",
      headers: viewerHeaders,
    })
    assert.equal(viewerDelComment.status, 403)

    const viewerDelAttachment = await request(
      `/tasks/${task.id}/attachments/${new mongoose.Types.ObjectId()}`,
      { method: "DELETE", headers: viewerHeaders },
    )
    assert.equal(viewerDelAttachment.status, 403)
    console.log("  [PASS] 7")

    // 8. Calendar validation
    console.log("[TEST 8] Calendar rejects invalid day and unknown projectSlug")
    const badDayRes = await request("/calendar", {
      method: "POST",
      headers: ownerHeaders,
      body: JSON.stringify({ title: "Bad Day Event", day: 32 }),
    })
    assert.equal(badDayRes.status, 422)

    const unknownProjCalRes = await request("/calendar", {
      method: "POST",
      headers: ownerHeaders,
      body: JSON.stringify({ title: "Ghost Project Event", day: 15, projectSlug: "nope" }),
    })
    assert.equal(unknownProjCalRes.status, 404)
    console.log("  [PASS] 8")

    // 9. Database readiness endpoints (/ready and /api/v1/ready)
    console.log("[TEST 9] Readiness endpoints verify active MongoDB connection")
    const readyRoot = await fetch(`http://127.0.0.1:${TEST_PORT}/ready`)
    assert.equal(readyRoot.status, 200)
    const readyRootJson = await readyRoot.json()
    assert.deepEqual(readyRootJson, { ok: true, status: "ready", db: "connected" })

    const readyApi = await request("/ready")
    assert.equal(readyApi.status, 200)
    assert.deepEqual(readyApi.data, { ok: true, status: "ready", db: "connected" })

    // 10. GET /auth/me returns fresh in-memory accessToken (for cross-origin Socket.IO after refresh) and never refreshToken
    const meWithToken = await request("/auth/me", { headers: ownerHeaders })
    assert.equal(meWithToken.status, 200)
    assert.equal(typeof meWithToken.data.accessToken, "string")
    assert.ok(meWithToken.data.accessToken.length > 20)
    assert.equal(meWithToken.data.refreshToken, undefined)
    console.log("  [PASS] 9")

    console.log("\n==================================================")
    console.log("ALL ALPHA AUDIT REGRESSION TESTS PASSED!")
    console.log("==================================================")
  } finally {
    try {
      await Promise.allSettled([
        Comment.deleteMany({ organizationId: { $in: createdOrgIds } }),
        Notification.deleteMany({ organizationId: { $in: createdOrgIds } }),
        CalendarEvent.deleteMany({ organizationId: { $in: createdOrgIds } }),
        Task.deleteMany({ organizationId: { $in: createdOrgIds } }),
        Project.deleteMany({ organizationId: { $in: createdOrgIds } }),
        Invitation.deleteMany({ organizationId: { $in: createdOrgIds } }),
        OrganizationMember.deleteMany({ organizationId: { $in: createdOrgIds } }),
        Organization.deleteMany({ _id: { $in: createdOrgIds } }),
        User.deleteMany({ _id: { $in: createdUserIds } }),
      ])
    } catch {}
    await mongoose.disconnect()
    if (server) {
      await new Promise((resolve) => server.close(resolve))
    }
  }
}

run().catch((error) => {
  console.error("Alpha regression test failure:", error)
  if (server) server.close()
  process.exit(1)
})
