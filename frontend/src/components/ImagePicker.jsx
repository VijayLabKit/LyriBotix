import { useEffect, useRef, useState } from "react";
import { ImagePlus, Trash2, Upload } from "lucide-react";

const MAX_BYTES = 1_500_000;

export default function ImagePicker({
  value,
  onChange,
  label = "Image",
  shape = "square",
  hint = "PNG, JPG or WebP up to 1.5 MB.",
}) {
  const [url, setUrl] = useState(value || "");
  const [error, setError] = useState("");
  const fileRef = useRef(null);

  useEffect(() => {
    // Sync the URL draft when the parent resets or replaces the value.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setUrl(value || "");
  }, [value]);

  const handleFile = (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setError("Please choose an image file.");
      return;
    }
    if (file.size > MAX_BYTES) {
      setError("Image must be 1.5 MB or smaller.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      if (!result) {
        setError("Could not read that image.");
        return;
      }
      setError("");
      onChange(result);
    };
    reader.onerror = () => setError("Could not read that image.");
    reader.readAsDataURL(file);
  };

  const handleRemove = () => {
    setUrl("");
    setError("");
    onChange("");
  };

  const applyUrl = () => {
    const next = url.trim();
    if (!next) return;
    setError("");
    onChange(next);
  };

  return (
    <div className="image-picker">
      <div className={`image-picker-preview ${shape}`}>
        {value ? <img src={value} alt="" /> : <ImagePlus size={22} />}
      </div>

      <div className="image-picker-controls">
        <div className="image-picker-row">
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="sr-only"
            onChange={handleFile}
            aria-label={`Upload ${label}`}
          />
          <button
            type="button"
            className="btn btn-secondary image-picker-btn"
            onClick={() => fileRef.current?.click()}
          >
            <Upload size={15} /> Upload image
          </button>
          {value && (
            <button
              type="button"
              className="btn btn-secondary image-picker-btn"
              onClick={handleRemove}
            >
              <Trash2 size={15} /> Remove
            </button>
          )}
        </div>

        <div className="image-picker-url">
          <input
            className="input-field"
            type="url"
            placeholder="Or paste an image URL"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            aria-label={`${label} URL`}
          />
          <button
            type="button"
            className="btn btn-secondary image-picker-url-btn"
            onClick={applyUrl}
            disabled={!url.trim() || url.trim() === (value || "")}
          >
            Use URL
          </button>
        </div>

        {error ? (
          <span className="form-error" role="alert">
            {error}
          </span>
        ) : (
          hint && <span className="form-hint">{hint}</span>
        )}
      </div>
    </div>
  );
}
