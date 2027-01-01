import { useState } from "react";
import { privateWrite } from "@/lib/auth-client";
import { useCatalogue } from "@/lib/catalogue";
import { Field, RowButtons } from "./fields";
import { secondary } from "./styles";

const megabytes = (bytes) => `${Math.round(bytes / 1024 / 1024 * 10) / 10} MB`;

/** Adds a picture by upload, or by its address on this website. */
function AddPhoto({ onAdd }) {
  const settings = useCatalogue("/admin/media/settings", { privateAccess: true });
  const [path, setPath] = useState("");
  const [state, setState] = useState({});
  const { uploads, maxBytes, types } = settings.data ?? {};

  async function upload(event) {
    const [file] = event.target.files;
    event.target.value = "";
    if (!file) return;
    if (!types.includes(file.type)) return setState({ error: "Choose a JPEG, PNG, or WebP picture." });
    if (file.size > maxBytes) return setState({ error: `Choose a picture of at most ${megabytes(maxBytes)}.` });
    setState({ uploading: file.name });
    try {
      const { id, url } = await privateWrite(`/admin/media?${new URLSearchParams({ name: file.name.slice(-200) })}`, "POST", file, { timeoutMs: 60_000 });
      onAdd({ assetId: id, url, alt: "", fresh: true });
      setState({ added: true });
    } catch (error) {
      setState({ error: error.message });
    }
  }
  function addPath() {
    if (!/^\/(?!\/)[^\s\\]+$/.test(path.trim())) return setState({ error: "Enter an address on this website that starts with one slash, such as /palak-paneer.jpg." });
    onAdd({ url: path.trim(), alt: "" });
    setPath("");
    setState({ added: true });
  }

  return (
    <div className="space-y-3 rounded-xl border border-dashed border-slate-700 p-3">
      {settings.error && <p role="alert" className="text-sm text-red-300">{settings.error.message}</p>}
      {uploads && (
        <label className="block text-sm font-medium text-slate-200">Upload a picture
          <input type="file" accept={types.join(",")} disabled={Boolean(state.uploading)} onChange={upload} className="mt-1 block w-full text-sm text-slate-300 file:mr-3 file:min-h-10 file:rounded-lg file:border-0 file:bg-slate-700 file:px-3 file:font-semibold file:text-white" />
          <span className="mt-1 block text-xs text-slate-400">JPEG, PNG, or WebP, at most {megabytes(maxBytes)}</span>
        </label>
      )}
      {uploads === false && <p className="text-sm text-slate-300">Uploads are off, because no image service is set up on this server. You can still use a picture that is part of the website.</p>}
      <div className="flex flex-wrap items-end gap-2">
        <Field className="min-w-52 flex-1" label="Or a picture of this website" placeholder="/palak-paneer.jpg" value={path} onChange={setPath} />
        <button type="button" className={secondary} disabled={!path.trim()} onClick={addPath}>Add picture</button>
      </div>
      <p role="status" className="text-sm text-slate-300">{state.uploading ? `Uploading ${state.uploading}…` : state.added ? "Added. Save the form to keep it." : ""}</p>
      {state.error && <p role="alert" className="text-sm text-red-300">{state.error}</p>}
    </div>
  );
}

/** One or several pictures with their descriptions. The first one is the main picture. */
export function PhotoList({ value, onChange, errors, name, max }) {
  function update(next) {
    // A picture uploaded a moment ago and taken out again belongs to nothing, so it is deleted now.
    for (const photo of value) if (photo.fresh && !next.some(({ assetId }) => assetId === photo.assetId)) privateWrite(`/admin/media/${photo.assetId}`, "DELETE").catch(() => {});
    onChange(next);
  }
  return (
    <div className="space-y-3">
      {value.length > 0 && (
        <ul className="space-y-3">
          {value.map((photo, index) => (
            <li key={photo.url} className="flex flex-wrap items-start gap-3 rounded-xl border border-slate-800 p-3">
              <img src={photo.url} alt="" className="h-20 w-24 rounded-lg bg-slate-800 object-cover" />
              <div className="min-w-48 flex-1">
                <Field label={max === 1 ? "Description of the picture" : index === 0 ? "Main picture: description" : `Picture ${index + 1}: description`} maxLength={200} value={photo.alt}
                  hint="For people who cannot see it" error={errors[`${name}.${index}.alt`]} onChange={(alt) => onChange(value.map((entry) => entry === photo ? { ...photo, alt } : entry))} />
              </div>
              <RowButtons list={value} index={index} name={`picture ${index + 1}`} sortable={max > 1} onChange={update} />
            </li>
          ))}
        </ul>
      )}
      {errors[name] && <p className="text-sm text-red-300">{errors[name]}</p>}
      {value.length < max && <AddPhoto onAdd={(photo) => { if (!value.some(({ url }) => url === photo.url)) onChange([...value, photo]); }} />}
    </div>
  );
}

export const PhotoField = ({ value, onChange, errors }) => <PhotoList name="photo" max={1} value={value ? [value] : []} errors={errors} onChange={([photo]) => onChange(photo ?? null)} />;
