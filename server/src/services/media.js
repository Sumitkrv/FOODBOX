import { randomUUID } from "node:crypto";
import { v2 as cloudinary } from "cloudinary";
import sharp from "sharp";
import { commerceTransaction } from "../config/commerce-transaction.js";
import { AddOn, Category, Ingredient, MealKit, MediaAsset, Recipe } from "../models/index.js";
import { AppError } from "../utils/app-error.js";
import { recordAudit } from "./audit.js";

const formats = {
  "image/jpeg": { format: "jpeg", extensions: ["jpg", "jpeg"] },
  "image/png": { format: "png", extensions: ["png"] },
  "image/webp": { format: "webp", extensions: ["webp"] },
};
export const contentTypes = Object.keys(formats);
const longestSide = 1800, smallestSide = 200, maxPixels = 16_000_000;
const megabytes = (bytes) => `${Math.round(bytes / 1024 / 1024 * 10) / 10} MB`;

/**
 * Checks a file by its content, not by what the browser says about it, and writes a new WebP.
 * Re-encoding drops location and camera data, and anything hidden after the picture.
 */
export async function normalizeImage(input, { type, name, maxBytes }) {
  if (!Object.hasOwn(formats, type)) throw new AppError(415, "UNSUPPORTED_IMAGE", "Upload a JPEG, PNG, or WebP image.");
  const { format, extensions } = formats[type];
  if (!extensions.includes(name.split(".").at(-1).toLowerCase())) {
    throw new AppError(422, "INVALID_IMAGE", "The file name does not match the kind of image. Export the picture again.");
  }
  if (!Buffer.isBuffer(input) || !input.length) throw new AppError(422, "INVALID_IMAGE", "Choose an image file.");
  if (input.length > maxBytes) throw new AppError(413, "PAYLOAD_TOO_LARGE", `Images must be at most ${megabytes(maxBytes)}.`);
  let picture;
  try {
    const image = sharp(input, { limitInputPixels: maxPixels, failOn: "warning" });
    const details = await image.metadata();
    if (details.format !== format || (details.pages ?? 1) !== 1) throw new Error("Unexpected image format");
    picture = await image.rotate().resize(longestSide, longestSide, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 85 }).toBuffer({ resolveWithObject: true });
  } catch {
    throw new AppError(422, "INVALID_IMAGE", "Choose a readable still image of at most 16 megapixels.");
  }
  const { data, info } = picture;
  if (Math.min(info.width, info.height) < smallestSide) {
    throw new AppError(422, "INVALID_IMAGE", `The picture must be at least ${smallestSide} pixels on each side.`);
  }
  return { data, width: info.width, height: info.height, bytes: data.length, format: "webp" };
}

/** Returns null when image uploads are not set up. The admin pages then say so. */
export function createMediaProvider(config) {
  if (config.media.provider !== "cloudinary") return null;
  cloudinary.config(config.cloudinary);
  return {
    name: "cloudinary",
    async upload(buffer, publicId) {
      try {
        const result = await new Promise((resolve, reject) => {
          const stream = cloudinary.uploader.upload_stream({
            public_id: publicId, resource_type: "image", format: "webp", overwrite: false, timeout: 15_000,
          }, (error, value) => error ? reject(error) : resolve(value));
          stream.on("error", reject);
          stream.end(buffer);
        });
        const url = new URL(result.secure_url);
        if (url.protocol !== "https:" || url.hostname !== "res.cloudinary.com" || result.public_id !== publicId) {
          throw new Error("Unexpected image response");
        }
        return { url: url.href };
      } catch (error) {
        throw new AppError(502, "IMAGE_UPLOAD_FAILED", "The image service could not complete the upload. Try again.", undefined, error);
      }
    },
    async remove(publicId) {
      const result = await cloudinary.uploader.destroy(publicId, { resource_type: "image", invalidate: true });
      if (!["ok", "not found"].includes(result.result)) throw new Error("Cloudinary image cleanup failed.");
    },
  };
}

function assetData({ _id, url, width, height, format, bytes, alt, originalName, createdAt }) {
  return { id: String(_id), url, width, height, format, bytes, alt, originalName, createdAt };
}

function requireProvider(provider) {
  if (!provider) throw new AppError(503, "IMAGE_SERVICE_UNAVAILABLE", "Image uploads are not set up on this server.");
}

export async function uploadMedia(provider, { input, type, name, alt }, { actor, requestId, logger, maxBytes }) {
  requireProvider(provider);
  const image = await normalizeImage(input, { type, name, maxBytes });
  const asset = await MediaAsset.create({
    provider: provider.name, publicId: `foodbox/catalog/${randomUUID()}`, originalName: name.slice(-120), alt, uploadedBy: actor,
  });
  let stored = false;
  try {
    const { url } = await provider.upload(image.data, asset.publicId);
    stored = true;
    return await commerceTransaction(async (session) => {
      const ready = await MediaAsset.findOneAndUpdate({ _id: asset._id, state: "uploading" }, {
        $set: { state: "ready", url, width: image.width, height: image.height, bytes: image.bytes, format: image.format },
      }, { session, returnDocument: "after", runValidators: true }).lean();
      if (!ready) throw new AppError(409, "CONFLICT", "The upload was cancelled. Try again.");
      await recordAudit(session, { actor, requestId }, { resourceType: "MEDIA", action: "UPLOADED", resource: ready._id, label: ready.originalName });
      return assetData(ready);
    });
  } catch (error) {
    // Undo what was stored. If that fails too, the record stays and `npm run media:clean` finishes the job.
    try {
      if (stored || error.code === "IMAGE_UPLOAD_FAILED") await provider.remove(asset.publicId);
      await MediaAsset.deleteOne({ _id: asset._id });
    } catch {
      logger.warn({ mediaId: asset.id }, "An unfinished upload needs cleaning up");
    }
    throw error;
  }
}

async function usage(id, session) {
  const places = [
    [MealKit, { "photos.asset": id }, "product"], [Category, { "photo.asset": id }, "category"], [AddOn, { "photo.asset": id }, "add-on"],
    [Ingredient, { "photo.asset": id }, "ingredient"], [Recipe, { "steps.photo.asset": id }, "recipe"],
  ];
  const found = [];
  for (const [Model, filter, kind] of places) {
    const records = await Model.find(filter).select("name").session(session ?? null).limit(5).lean();
    found.push(...records.map(({ name }) => ({ field: kind, message: name })));
  }
  return found;
}

/** Deletes an unused file. The record is marked first, so a crash in between can be finished later. */
export async function removeMedia(provider, id, { actor, requestId } = {}) {
  requireProvider(provider);
  const asset = await commerceTransaction(async (session) => {
    const record = await MediaAsset.findById(id).session(session);
    if (!record) throw new AppError(404, "NOT_FOUND", "This image was not found.");
    const used = await usage(record._id, session);
    if (used.length) throw new AppError(409, "MEDIA_IN_USE", "This image is still in use. Remove it from these records first.", used);
    if (record.state !== "removing") {
      record.state = "removing";
      await record.save({ session });
      if (actor) await recordAudit(session, { actor, requestId }, { resourceType: "MEDIA", action: "REMOVED", resource: record._id, label: record.originalName });
    }
    return record;
  });
  try {
    await provider.remove(asset.publicId);
  } catch (error) {
    throw new AppError(502, "IMAGE_REMOVAL_FAILED", "The image service did not confirm the removal. Try again.", undefined, error);
  }
  await MediaAsset.deleteOne({ _id: asset._id, state: "removing" });
}

/** After a saved change, removes files that nothing uses any more. A failure never undoes the change. */
export async function discardUnused(ids, { media, logger, actor, requestId }) {
  for (const id of ids) {
    try {
      await removeMedia(media, id, { actor, requestId });
    } catch (error) {
      if (!["MEDIA_IN_USE", "NOT_FOUND", "IMAGE_SERVICE_UNAVAILABLE"].includes(error.code)) {
        logger.warn({ mediaId: String(id) }, "An unused image needs cleaning up");
      }
    }
  }
}

/** Files that no record uses: uploads from an editor closed without saving, and interrupted work. */
export async function findUnusedMedia({ olderThanHours = 24 } = {}) {
  const assets = await MediaAsset.find({ updatedAt: { $lt: new Date(Date.now() - olderThanHours * 3_600_000) } }).lean();
  const unused = [];
  for (const asset of assets) if (!(await usage(asset._id)).length) unused.push(asset);
  return unused;
}

/**
 * Turns the photos of a request into stored photos. A photo is an uploaded file, a file of this
 * website, or one the record already has. Other addresses are refused, so nothing is fetched or
 * shown from an address that someone typed.
 */
export async function resolvePhotos(input, current, session, field) {
  const existing = new Set(current.map(({ url }) => url));
  const wanted = input.filter(({ assetId }) => assetId).map(({ assetId }) => assetId);
  const assets = new Map();
  if (wanted.length) {
    const ids = [...new Set(wanted)];
    // The write makes a removal at the same moment fail, and the other way round.
    const claimed = await MediaAsset.updateMany({ _id: { $in: ids }, state: "ready" }, { $set: { lastUsedAt: new Date() } }, { session });
    if (claimed.matchedCount !== ids.length) {
      throw new AppError(422, "VALIDATION_ERROR", "An image is no longer available. Upload it again.", [{ field: `body.${field}`, message: "Upload this image again." }]);
    }
    for (const asset of await MediaAsset.find({ _id: { $in: ids } }).session(session).lean()) assets.set(String(asset._id), asset);
  }
  return input.map(({ assetId, url, alt }) => {
    if (assetId) return { asset: assetId, url: assets.get(assetId).url, alt };
    if (!url.startsWith("/") && !existing.has(url)) {
      throw new AppError(422, "VALIDATION_ERROR", "Upload the image instead of linking to it.", [{ field: `body.${field}`, message: "Links to other websites are not accepted." }]);
    }
    return { url, alt };
  });
}

export const assetIds = (photos) => photos.filter((photo) => photo?.asset).map(({ asset }) => String(asset));
