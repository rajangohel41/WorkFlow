import mongoose from "mongoose"
import { env } from "../config/env.js"

let connectionPromise = null
let listenersAttached = false

function attachConnectionListeners() {
  if (listenersAttached) return
  listenersAttached = true

  mongoose.connection.on("disconnected", () => {
    connectionPromise = null
  })
  mongoose.connection.on("error", () => {
    if (mongoose.connection.readyState !== 1) {
      connectionPromise = null
    }
  })
}

export async function connectDb() {
  mongoose.set("strictQuery", true)
  attachConnectionListeners()

  if (mongoose.connection.readyState === 1) {
    return mongoose.connection
  }
  if (!connectionPromise) {
    connectionPromise = mongoose
      .connect(env.mongoUri, {
        serverSelectionTimeoutMS: 8000,
        socketTimeoutMS: 45000,
        maxPoolSize: 10,
        minPoolSize: 0,
      })
      .catch((err) => {
        connectionPromise = null
        throw err
      })
  }
  await connectionPromise
  return mongoose.connection
}
