import fs from "node:fs"
import path from "node:path"
import { Hono } from "hono"
import { HTTPException } from "hono/http-exception"
import { parseBookLabel, ReviewFixRunRequest } from "@adt/types"
import type { TaskService } from "../services/task-service.js"
import { readProviderCredentials } from "../middleware/provider-credentials.js"
import { readReviewFixReport, runReviewFix } from "../services/review-fix-service.js"

function resolveBook(label: string, booksDir: string): string {
  let safeLabel: string
  try {
    safeLabel = parseBookLabel(label)
  } catch (err) {
    throw new HTTPException(400, { message: err instanceof Error ? err.message : String(err) })
  }
  if (!fs.existsSync(path.join(path.resolve(booksDir), safeLabel, `${safeLabel}.db`))) {
    throw new HTTPException(404, { message: `Book not found: ${safeLabel}` })
  }
  return safeLabel
}

export function createReviewFixRoutes(
  booksDir: string,
  promptsDir: string,
  webAssetsDir: string,
  configPath?: string,
  taskService?: TaskService,
): Hono {
  const app = new Hono()

  // GET /books/:label/review-fix — the latest Review and Fix report, if any.
  app.get("/books/:label/review-fix", (c) => {
    const safeLabel = resolveBook(c.req.param("label"), booksDir)
    return c.json(readReviewFixReport(safeLabel, booksDir))
  })

  // POST /books/:label/review-fix — audit and fix the whole book as a background task.
  app.post("/books/:label/review-fix", async (c) => {
    const safeLabel = resolveBook(c.req.param("label"), booksDir)
    if (!fs.existsSync(webAssetsDir)) {
      throw new HTTPException(500, { message: "Web assets directory not found" })
    }
    const body = ReviewFixRunRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) throw new HTTPException(400, { message: "Invalid Review and Fix request" })
    if (!taskService) throw new HTTPException(503, { message: "Background tasks are unavailable" })

    const running = taskService.getActiveTasks(safeLabel).find((task) => task.kind === "review-fix" && task.status === "running")
    if (running) return c.json({ status: "submitted", taskId: running.taskId })

    const credentials = readProviderCredentials(c)
    const { taskId } = taskService.submitTask(
      safeLabel,
      "review-fix",
      body.data.auditOnly ? "Reviewing the book" : "Reviewing and fixing the book",
      async (emitProgress) => {
        const report = await runReviewFix({
          label: safeLabel,
          booksDir,
          promptsDir,
          webAssetsDir,
          configPath,
          credentials,
          auditOnly: body.data.auditOnly,
          pageIds: body.data.pageIds,
          emitProgress,
        })
        return { summary: report.summary }
      },
      { url: `/books/${safeLabel}/review-fix` },
    )
    return c.json({ status: "submitted", taskId })
  })

  return app
}
