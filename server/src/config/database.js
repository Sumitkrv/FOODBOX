import { setTimeout as delay } from "node:timers/promises";
import mongoose from "mongoose";

mongoose.set({
  autoCreate: false,
  autoIndex: false,
  bufferCommands: false,
});

const retryable = new Set(["MongooseServerSelectionError", "MongoServerSelectionError", "MongoNetworkError", "MongoNetworkTimeoutError"]);
let connecting;

async function connect(config, { logger, waitMs }) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await mongoose.connect(config.mongoUri, {
        dbName: config.mongoDbName,
        serverSelectionTimeoutMS: config.mongoSelectionTimeoutMs,
        maxPoolSize: config.mongoMaxPoolSize,
        autoIndex: false,
        autoCreate: false,
      });
      break;
    } catch (error) {
      // A wrong password or malformed address will not fix itself, so only network failures are retried.
      if (!retryable.has(error.name) || attempt >= config.mongoConnectAttempts) throw error;
      logger?.warn({ attempt, attempts: config.mongoConnectAttempts, errorType: error.name }, "MongoDB is unreachable. Retrying");
      await delay(waitMs * 2 ** (attempt - 1));
    }
  }
  if (config.authSecret) {
    const topology = await mongoose.connection.db.command({ hello: 1 }, { timeoutMS: 2000 });
    if (!topology.setName && topology.msg !== "isdbgrid") {
      const error = new Error("Authentication requires a MongoDB replica set or sharded cluster.");
      error.code = "AUTH_REPLICA_SET_REQUIRED";
      throw error;
    }
  }
}

export function connectDatabase(config, { logger, waitMs = 1000 } = {}) {
  if (!config.mongoUri || !config.mongoDbName) {
    return Promise.reject(new Error("Set MONGODB_URI and MONGODB_DB_NAME before connecting to MongoDB."));
  }
  // Callers that overlap share one attempt instead of opening a second pool.
  connecting ??= connect(config, { logger, waitMs }).finally(() => { connecting = undefined; });
  return connecting;
}

// The driver reconnects on its own after a lost connection. These events make that visible.
// Call this after connecting: Mongoose emits a late "error" event when a first connection fails.
export function watchDatabase(logger) {
  const events = {
    connected: () => logger.info("MongoDB connected"),
    disconnected: () => logger.warn("MongoDB disconnected"),
    error: (error) => logger.error({ errorType: error.name }, "MongoDB connection error"),
  };
  for (const [event, report] of Object.entries(events)) mongoose.connection.on(event, report);
  return () => {
    for (const [event, report] of Object.entries(events)) mongoose.connection.off(event, report);
  };
}

export function disconnectDatabase() {
  return mongoose.disconnect();
}

export async function isDatabaseReady() {
  if (mongoose.connection.readyState !== 1) return false;
  try {
    await mongoose.connection.db.command({ ping: 1 }, { timeoutMS: 1000 });
    return true;
  } catch {
    return false;
  }
}

export function isDatabaseConnected() {
  return mongoose.connection.readyState === 1;
}
