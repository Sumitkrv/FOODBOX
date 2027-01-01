# 22. Media upload setup

Uploads are optional. Without them, administrators can use pictures that are part of the website, such as `/palak-paneer.jpg`, and the form says that uploads are off.

> Uploads were tested with a stand-in for the image service. They have **not** been tested with a real Cloudinary account.

## Turn uploads on

1. Create a [Cloudinary](https://cloudinary.com/) account and open **Settings > API Keys**.
2. Add the values to `server/.env`. Never commit them, and never give them a `VITE_` name.

```ini
MEDIA_PROVIDER=cloudinary
CLOUDINARY_CLOUD_NAME=<cloud name>
CLOUDINARY_API_KEY=<API key>
CLOUDINARY_API_SECRET=<API secret>
```

3. Restart the API.
4. Open **Admin > Products**, edit a product, and upload a small picture. Save, reload the page, and check that it appears.

| Setting | Default | Meaning |
| --- | --- | --- |
| `MEDIA_PROVIDER` | `cloudinary` when a cloud name is set, otherwise `off` | `cloudinary` or `off` |
| `MAX_IMAGE_UPLOAD_BYTES` | `5242880` | Largest file, from 100,000 to 10,485,760 bytes |

With `cloudinary`, the API does not start until all three values are set.

## What happens to a file

1. The API checks the sign-in, the `ADMIN` role, and the CSRF token.
2. It checks the size, file name, type, and content. Only still JPEG, PNG, and WebP pictures of 200 pixels or more per side and up to 16 megapixels are accepted.
3. It writes a new WebP of at most 1,800 pixels per side. This removes location data and anything hidden in the file.
4. It stores the file at Cloudinary under a random name and saves a media record.

The browser never talks to Cloudinary directly and never receives a key.

## Removing files

- A picture that is taken out of its last record is deleted from the service.
- A picture still in use cannot be deleted (`MEDIA_IN_USE`).
- If an upload is interrupted or a deletion fails, clean up later:

```powershell
npm --prefix server run media:clean              # shows what would be removed
npm --prefix server run media:clean -- --apply
```

## Errors

| Code | Meaning |
| --- | --- |
| `IMAGE_SERVICE_UNAVAILABLE` | Uploads are off |
| `UNSUPPORTED_IMAGE` | Not a JPEG, PNG, or WebP |
| `INVALID_IMAGE` | The file is damaged, too small, animated, or does not match its name |
| `PAYLOAD_TOO_LARGE` | The file is above the limit |
| `IMAGE_UPLOAD_FAILED` | The image service did not answer correctly. Nothing was saved |

If the website uses a content security policy, `res.cloudinary.com` must be allowed for images. `vercel.json` already allows it.
