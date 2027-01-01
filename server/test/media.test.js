import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { Writable } from "node:stream";
import { test } from "node:test";
import { v2 as cloudinary } from "cloudinary";
import sharp from "sharp";
import { parseEnv } from "../src/config/env.js";
import { createMediaProvider, normalizeImage } from "../src/services/media.js";
import { picture } from "../test-support/catalogue.js";

const options = (fields = {}) => ({ type: "image/png", name: "dish.png", maxBytes: 5_242_880, ...fields });
const refused = (input, fields, code) => assert.rejects(normalizeImage(input, options(fields)), { code });
const cloud = { CLOUDINARY_CLOUD_NAME: "example", CLOUDINARY_API_KEY: "example", CLOUDINARY_API_SECRET: "example" };
const settings = (fields) => parseEnv({ NODE_ENV: "test", APP_ORIGIN: "https://store.example.test", AUTH_SECRET: randomBytes(32).toString("base64url"), ...fields });

test("pictures are checked by their content and written again as WebP", async () => {
  const png = await picture().png().toBuffer();
  const result = await normalizeImage(png, options());
  assert.deepEqual([result.width, result.height, result.format, (await sharp(result.data).metadata()).format], [400, 300, "webp", "webp"]);
  const large = await normalizeImage(await picture({ width: 3000, height: 1000 }).png().toBuffer(), options());
  assert.deepEqual([large.width, large.height], [1800, 600]);

  await refused(png, { type: "image/jpeg", name: "dish.jpg" }, "INVALID_IMAGE");
  await refused(png, { name: "dish.svg" }, "INVALID_IMAGE");
  await refused(png, { type: "image/svg+xml", name: "dish.svg" }, "UNSUPPORTED_IMAGE");
  await refused(png, { type: "constructor", name: "dish.png" }, "UNSUPPORTED_IMAGE");
  await refused(Buffer.from("<script>alert(1)</script>"), {}, "INVALID_IMAGE");
  await refused(png.subarray(0, 60), {}, "INVALID_IMAGE");
  await refused(Buffer.alloc(0), {}, "INVALID_IMAGE");
  await refused(png, { maxBytes: 100 }, "PAYLOAD_TOO_LARGE");
  await refused(await picture({ width: 100 }).png().toBuffer(), {}, "INVALID_IMAGE");
  await refused(await picture({ width: 5000, height: 4000 }).png().toBuffer(), {}, "INVALID_IMAGE");
});

test("location and camera details do not survive an upload", async () => {
  const jpeg = await picture().withExif({ IFD0: { Copyright: "PRIVATE-NOTE" }, IFD3: { GPSLatitudeRef: "N" } }).jpeg().toBuffer();
  assert.ok((await sharp(jpeg).metadata()).exif);
  const { data } = await normalizeImage(Buffer.concat([jpeg, Buffer.from("hidden-after-the-picture")]), options({ type: "image/jpeg", name: "dish.JPG" }));
  assert.equal((await sharp(data).metadata()).exif, undefined);
  assert.ok(!data.includes("PRIVATE-NOTE") && !data.includes("hidden-after-the-picture"));
});

test("uploads stay off until the image service is set up", () => {
  assert.equal(createMediaProvider(settings()), null);
  assert.equal(createMediaProvider(settings({ ...cloud, MEDIA_PROVIDER: "off" })), null);
  assert.equal(createMediaProvider(settings(cloud)).name, "cloudinary");
  assert.throws(() => settings({ MEDIA_PROVIDER: "cloudinary" }), /CLOUDINARY/);
  for (const size of ["1000", "99999999"]) assert.throws(() => settings({ MAX_IMAGE_UPLOAD_BYTES: size }), /MAX_IMAGE_UPLOAD_BYTES/);
});

// The Cloudinary library is replaced here. No request leaves this computer.
test("replies of the image service are checked, and its errors are not repeated", async (t) => {
  let reply;
  t.mock.method(cloudinary.uploader, "upload_stream", (settingsForUpload, done) => {
    const chunks = [];
    return new Writable({
      write(chunk, _encoding, next) { chunks.push(chunk); next(); },
      final(next) { next(); reply(settingsForUpload, Buffer.concat(chunks), done); },
    });
  });
  const provider = createMediaProvider(settings(cloud));
  const stored = Buffer.from("picture");
  reply = ({ public_id }, sent, done) => {
    assert.deepEqual(sent, stored);
    done(undefined, { public_id, secure_url: `https://res.cloudinary.com/example/image/upload/${public_id}.webp` });
  };
  assert.equal((await provider.upload(stored, "foodbox/one")).url, "https://res.cloudinary.com/example/image/upload/foodbox/one.webp");
  for (const wrong of [
    (_, __, done) => done(new Error("secret account detail")),
    ({ public_id }, __, done) => done(undefined, { public_id, secure_url: "https://evil.example/one.webp" }),
    ({ public_id }, __, done) => done(undefined, { public_id, secure_url: "http://res.cloudinary.com/one.webp" }),
    (_, __, done) => done(undefined, { public_id: "another", secure_url: "https://res.cloudinary.com/one.webp" }),
    (_, __, done) => done(undefined, {}),
  ]) {
    reply = wrong;
    await assert.rejects(provider.upload(stored, "foodbox/one"), (error) => error.code === "IMAGE_UPLOAD_FAILED" && error.status === 502 && !error.message.includes("secret"));
  }
  const destroy = t.mock.method(cloudinary.uploader, "destroy", async () => ({ result: "ok" }));
  await provider.remove("foodbox/one");
  destroy.mock.mockImplementation(async () => ({ result: "error" }));
  await assert.rejects(provider.remove("foodbox/one"));
});
