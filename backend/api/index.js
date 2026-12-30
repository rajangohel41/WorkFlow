import { createServer } from "node:http"
import app from "../src/app.js"
import { initSocketServer } from "../src/sockets/index.js"

const server = createServer(app)
const isVercelServerless =
  process.env.VERCEL === "1" || process.env.VERCEL === "true"

// Vercel Serverless Functions do not support persistent WebSocket servers.
// Skip Socket.IO / Redis pub-sub initialization during serverless cold starts
// so HTTP routes (including /health) do not spawn background Redis reconnect loops.
// Use backend/src/index.js on a stateful Node host for persistent real-time collaboration.
if (!isVercelServerless || process.env.ENABLE_SERVERLESS_SOCKETS === "true") {
  initSocketServer(server, app)
}

app.server = server

export { server, app, isVercelServerless }
export default app
