import { ArrowLeft, ArrowRight, Check, Plus, Workflow, X } from "lucide-react"
import { useRef, useState } from "react"
import { useNavigate } from "react-router-dom"
import { useQueryClient } from "@tanstack/react-query"
import { Button, Field } from "../components/ui/index.jsx"
import { authService } from "../services/authService.js"
import { projectService } from "../services/projectService.js"
import { useAppStore } from "../store/useAppStore.js"
import { queryKeys } from "../hooks/queryKeys.js"
import { setOrganizationId } from "../api/client.js"

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export default function OnboardingPage() {
  const [step, setStep] = useState(1)
  const [teamType, setTeamType] = useState("Product & engineering")
  const [workspaceName, setWorkspaceName] = useState("")
  const [workspaceSlug, setWorkspaceSlug] = useState("")
  const [projectType, setProjectType] = useState("Kanban")
  const [projectName, setProjectName] = useState("")
  const [invite, setInvite] = useState("")
  const [invites, setInvites] = useState([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [fieldErrors, setFieldErrors] = useState({})

  const workspaceInputRef = useRef(null)
  const slugInputRef = useRef(null)
  const inviteInputRef = useRef(null)
  const projectInputRef = useRef(null)

  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const setOrganization = useAppStore((state) => state.setOrganization)

  const clearFieldError = (field) => {
    setFieldErrors((prev) => {
      if (!prev[field]) return prev
      const nextErrors = { ...prev }
      delete nextErrors[field]
      return nextErrors
    })
  }

  const validateStep = (targetStep) => {
    const errs = {}
    if (targetStep === 2) {
      const trimmedName = workspaceName.trim()
      if (!trimmedName) {
        errs.workspaceName = "Workspace name is required."
      } else if (trimmedName.length > 100) {
        errs.workspaceName = "Workspace name must be 100 characters or fewer."
      }
      const trimmedSlug = workspaceSlug.trim().toLowerCase()
      if (trimmedSlug && !SLUG_RE.test(trimmedSlug)) {
        errs.workspaceSlug = "Use lowercase letters, numbers, and hyphens only."
      }
      setFieldErrors(errs)
      if (errs.workspaceName) {
        workspaceInputRef.current?.focus()
        return false
      }
      if (errs.workspaceSlug) {
        slugInputRef.current?.focus()
        return false
      }
    }
    if (targetStep === 4) {
      const trimmedProj = projectName.trim()
      if (!trimmedProj) {
        errs.projectName = "Project name is required (or click Skip setup above)."
      } else if (trimmedProj.length > 100) {
        errs.projectName = "Project name must be 100 characters or fewer."
      }
      setFieldErrors(errs)
      if (errs.projectName) {
        projectInputRef.current?.focus()
        return false
      }
    }
    setFieldErrors({})
    return true
  }

  const addInvite = () => {
    const normalized = invite.trim().toLowerCase()
    if (!normalized) {
      setFieldErrors((prev) => ({ ...prev, invite: "Enter an email address to add." }))
      inviteInputRef.current?.focus()
      return
    }
    if (!EMAIL_RE.test(normalized)) {
      setFieldErrors((prev) => ({ ...prev, invite: "Enter a valid email address." }))
      inviteInputRef.current?.focus()
      return
    }
    if (invites.includes(normalized)) {
      setFieldErrors((prev) => ({ ...prev, invite: "This email is already in your invite list." }))
      inviteInputRef.current?.focus()
      return
    }
    setInvites([...invites, normalized])
    setInvite("")
    clearFieldError("invite")
  }

  const handleFinish = async (skipValidation = false) => {
    if (loading) return
    if (!skipValidation) {
      if (!validateStep(2)) {
        setStep(2)
        return
      }
      if (!validateStep(4)) {
        setStep(4)
        return
      }
    }
    try {
      setLoading(true)
      setError("")
      const result = await authService.completeOnboarding({
        workspaceName: workspaceName.trim() || "My Workspace",
        workspaceSlug: workspaceSlug.trim().toLowerCase() || undefined,
        invites,
      })

      if (result.organization) {
        setOrganizationId(result.organization.id)
        setOrganization(result.organization)
      }

      if (projectName.trim()) {
        try {
          await projectService.create({
            name: projectName.trim(),
            description: "Initial workspace project.",
            status: "Planning",
          })
        } catch {
          // ignore initial project creation error if duplicate
        }
      }

      await queryClient.invalidateQueries({ queryKey: queryKeys.me })
      await queryClient.invalidateQueries({ queryKey: queryKeys.organizations })
      navigate("/dashboard")
    } catch (err) {
      setError(err.message || "Failed to complete onboarding.")
    } finally {
      setLoading(false)
    }
  }

  const next = () => {
    if (loading) return
    setError("")
    if (step === 4) {
      handleFinish(false)
      return
    }
    if (!validateStep(step)) return
    setStep(step + 1)
  }

  const content = {
    1: {
      title: "Welcome to WorkFlow",
      subtitle:
        "Let's tailor your workspace so your team can hit the ground running.",
      body: (
        <div className="onboarding-choice">
          {[
            "Product & engineering",
            "Design & creative",
            "Marketing",
            "Operations",
          ].map((name) => (
            <button
              type="button"
              className={teamType === name ? "selected" : ""}
              onClick={() => setTeamType(name)}
              key={name}
            >
              {name}
              {teamType === name && <Check size={15} />}
            </button>
          ))}
        </div>
      ),
    },
    2: {
      title: "Create your workspace",
      subtitle:
        "Your workspace is where your team will manage projects and collaborate.",
      body: (
        <>
          <Field label="Workspace name" required error={fieldErrors.workspaceName}>
            <input
              ref={workspaceInputRef}
              className={`input ${fieldErrors.workspaceName ? "input-invalid" : ""}`}
              value={workspaceName}
              onChange={(e) => {
                setWorkspaceName(e.target.value)
                clearFieldError("workspaceName")
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault()
                  next()
                }
              }}
              placeholder="Acme Technologies"
              aria-invalid={Boolean(fieldErrors.workspaceName)}
              required
            />
          </Field>
          <Field
            label="Workspace URL"
            hint="Optional. Lowercase letters, numbers, and hyphens only."
            error={fieldErrors.workspaceSlug}
          >
            <div className="input-prefix">
              <span>workflow.com/</span>
              <input
                ref={slugInputRef}
                className={`input ${fieldErrors.workspaceSlug ? "input-invalid" : ""}`}
                value={workspaceSlug}
                onChange={(e) => {
                  setWorkspaceSlug(e.target.value)
                  clearFieldError("workspaceSlug")
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault()
                    next()
                  }
                }}
                placeholder="acme"
                aria-invalid={Boolean(fieldErrors.workspaceSlug)}
              />
            </div>
          </Field>
        </>
      ),
    },
    3: {
      title: "Invite your team",
      subtitle:
        "Work is better together. Invite teammates now, or add them later.",
      body: (
        <div className="invite-list">
          <Field label="Teammate email" hint="Optional — you can also invite later." error={fieldErrors.invite}>
            <div style={{ display: "flex", gap: "8px", width: "100%" }}>
              <input
                ref={inviteInputRef}
                className={`input ${fieldErrors.invite ? "input-invalid" : ""}`}
                type="email"
                value={invite}
                onChange={(event) => {
                  setInvite(event.target.value)
                  clearFieldError("invite")
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault()
                    addInvite()
                  }
                }}
                placeholder="teammate@company.com"
                aria-invalid={Boolean(fieldErrors.invite)}
              />
              <Button type="button" variant="secondary" onClick={addInvite}>
                <Plus size={14} /> Add
              </Button>
            </div>
          </Field>
          {invites.map((email) => (
            <span key={email}>
              {email}
              <button
                type="button"
                onClick={() =>
                  setInvites(invites.filter((item) => item !== email))
                }
                aria-label={`Remove ${email}`}
              >
                <X size={14} />
              </button>
            </span>
          ))}
        </div>
      ),
    },
    4: {
      title: "Create your first project",
      subtitle:
        "Give your team a focused place to organize tasks, files, and decisions.",
      body: (
        <>
          <Field label="Project name" required error={fieldErrors.projectName}>
            <input
              ref={projectInputRef}
              className={`input ${fieldErrors.projectName ? "input-invalid" : ""}`}
              value={projectName}
              onChange={(e) => {
                setProjectName(e.target.value)
                clearFieldError("projectName")
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault()
                  next()
                }
              }}
              placeholder="Website Redesign"
              aria-invalid={Boolean(fieldErrors.projectName)}
              required
            />
          </Field>
          <Field label="Project type">
            <div className="project-types">
              {["Kanban", "Simple list", "Timeline"].map((name, index) => (
                <button
                  type="button"
                  className={projectType === name ? "selected" : ""}
                  onClick={() => setProjectType(name)}
                  key={name}
                >
                  <span>{index === 0 ? "▦" : index === 1 ? "☷" : "⇥"}</span>
                  {name}
                </button>
              ))}
            </div>
          </Field>
        </>
      ),
    },
  }[step]

  return (
    <div className="onboarding">
      <header>
        <div className="auth-brand">
          <span>
            <Workflow size={21} />
          </span>
          <strong>WorkFlow</strong>
        </div>
        <button type="button" onClick={() => handleFinish(true)} disabled={loading}>
          {loading ? "Setting up..." : "Skip setup"}
        </button>
      </header>
      <main>
        <div className="stepper">
          {[1, 2, 3, 4].map((number) => (
            <span key={number} className={number <= step ? "active" : ""}>
              <i>{number < step ? <Check size={13} /> : number}</i>
              <b>{["Welcome", "Workspace", "Team", "Project"][number - 1]}</b>
            </span>
          ))}
        </div>
        <div className="onboarding-card">
          <span className="step-label">STEP {step} OF 4</span>
          <h1>{content.title}</h1>
          <p>{content.subtitle}</p>
          <div className="onboarding-body">{content.body}</div>
          {error && <p className="form-error" role="alert">{error}</p>}
          <footer>
            {step > 1 ? (
              <Button
                type="button"
                variant="secondary"
                icon={ArrowLeft}
                onClick={() => {
                  setFieldErrors({})
                  setError("")
                  setStep(step - 1)
                }}
                disabled={loading}
              >
                Back
              </Button>
            ) : (
              <span />
            )}
            <Button type="button" onClick={next} loading={loading}>
              {step === 4 ? (loading ? "Creating..." : "Finish setup") : "Continue"}
              {!loading && <ArrowRight size={16} />}
            </Button>
          </footer>
        </div>
      </main>
    </div>
  )
}
