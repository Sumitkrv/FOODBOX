// Turns a local mongod started with --replSet into a one-member replica set, which
// transactions need. It only talks to this computer and changes nothing if already set up.
import mongoose from "mongoose";
import { loadConfig } from "../src/config/env.js";

try {
  const { mongoUri } = loadConfig();
  if (!mongoUri) throw new Error("Set MONGODB_URI and MONGODB_DB_NAME in server/.env first.");
  const uri = new URL(mongoUri);
  const name = uri.searchParams.get("replicaSet");
  if (uri.protocol !== "mongodb:" || !["localhost", "127.0.0.1"].includes(uri.hostname)) {
    throw new Error("This command only sets up a MongoDB server on this computer. Atlas clusters are already replica sets.");
  }
  if (!name) throw new Error("Add ?replicaSet=rs0 to MONGODB_URI, using the name given to mongod --replSet.");
  const host = `${uri.hostname}:${uri.port || 27017}`;
  await mongoose.connect(`mongodb://${host}/?directConnection=true`, { serverSelectionTimeoutMS: 5000 });
  const admin = mongoose.connection.db.admin();
  const state = await admin.command({ hello: 1 });
  if (state.setName) {
    console.log(`Replica set ${state.setName} is already set up.`);
  } else {
    await admin.command({ replSetInitiate: { _id: name, members: [{ _id: 0, host }] } });
    console.log(`Replica set ${name} is ready on ${host}.`);
  }
} catch (error) {
  console.error(error.codeName === "NoReplicationEnabled"
    ? "Start mongod with --replSet and the name used in MONGODB_URI, then run this again."
    : error.name === "Error" ? error.message : `Setup failed (${error.name}). Check that mongod is running on the port in MONGODB_URI.`);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
