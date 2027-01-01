import { setTimeout as delay } from "node:timers/promises";
import mongoose from "mongoose";
import { AppError } from "../utils/app-error.js";

const attempts = 40;

/** A single MongoDB server cannot run transactions. It answers the first operation with this error. */
const withoutTransactions = (error) => /transaction numbers are only allowed|does not support retryable writes/i.test(error?.message ?? "");

const followUps = new WeakMap();

/** Runs a task once after the transaction of this session was saved, and not at all when it was not. */
export function afterCommit(session, task) {
  const tasks = followUps.get(session);
  if (!tasks) throw new Error("This needs a transaction that was started here.");
  tasks.push(task);
}

/**
 * Runs work that must be saved completely or not at all. The driver repeats it after a conflict with
 * another change, and repeats the commit when its result was lost. Both are limited: after `attempts`
 * runs, or a commit of 10 seconds, it stops with an error. Work must load its documents itself, so
 * that a repeat starts from the current state, and must not run two operations at the same time.
 */
export async function commerceTransaction(work) {
  let runs = 0, tasks = [];
  try {
    const result = await mongoose.connection.getClient().withSession((session) => session.withTransaction(async () => {
      runs += 1;
      followUps.set(session, tasks = []);
      if (runs > attempts) throw new AppError(503, "TOO_BUSY", "Too many changes are being saved at the same time. Try again in a moment.");
      // Lets the change that won finish first. The transaction has not started yet at this point.
      if (runs > 1) await delay(Math.random() * Math.min(150, 5 * 2 ** runs));
      return work(session);
    }, { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" }, maxCommitTimeMS: 10_000 }));
    for (const task of tasks) await task();
    return result;
  } catch (error) {
    if (!withoutTransactions(error)) throw error;
    // There is no fallback without a transaction: it could leave stock, orders, and payments half changed.
    throw new AppError(503, "TRANSACTIONS_UNAVAILABLE", "The database cannot save this change safely.", undefined, error);
  }
}
