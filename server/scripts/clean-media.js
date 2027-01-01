import { parseArgs } from "node:util";
import { connectDatabase, disconnectDatabase } from "../src/config/database.js";
import { loadConfig } from "../src/config/env.js";
import { createMediaProvider, findUnusedMedia, removeMedia } from "../src/services/media.js";

try {
  const { values: { apply = false } } = parseArgs({ options: { apply: { type: "boolean" } } });
  const config = loadConfig();
  if (!config.mongoUri) throw new Error("Set MONGODB_URI and MONGODB_DB_NAME first.");
  await connectDatabase(config);
  const unused = await findUnusedMedia();
  console.log(`Images that nothing has used for a day: ${unused.length}`);
  for (const { originalName, state, createdAt } of unused) console.log(`  ${originalName ?? "unnamed"} (${state}, ${createdAt.toISOString().slice(0, 10)})`);
  if (!apply) {
    console.log("Nothing was removed. Run again with --apply to remove them.");
  } else if (unused.length) {
    const provider = createMediaProvider(config);
    if (!provider) throw new Error("Set the Cloudinary settings first. The files are stored there.");
    let removed = 0;
    for (const { _id } of unused) {
      try {
        await removeMedia(provider, _id);
        removed += 1;
      } catch (error) {
        console.error(`  Not removed: ${error.message}`);
        process.exitCode = 1;
      }
    }
    console.log(`Removed: ${removed}`);
  }
} catch (error) {
  const known = error.name === "Error" || /^ERR_PARSE_ARGS/.test(error.code ?? "");
  console.error(known ? error.message : `Image cleanup failed (${error.name}).`);
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}
