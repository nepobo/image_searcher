import { useEffect, useState } from "react";

interface PhotoRecord {
  file: string;
  title?: string;
  view_type?: string;
}

interface Category {
  slug: string;
  label: string;
  images: PhotoRecord[];
}

interface Props {
  folder: string;
  /** Bump to refetch after a download finishes. */
  refreshToken: number;
}

export default function PhotoGrid({ folder, refreshToken }: Props) {
  const [categories, setCategories] = useState<Category[]>([]);
  // Server-sanitised folder name ("Pokhara in Nepal" -> "Pokhara-in-Nepal").
  // Starts as the raw prop and is corrected from the manifest response.
  const [resolvedFolder, setResolvedFolder] = useState(folder);
  const [loaded, setLoaded] = useState(false);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [exporting, setExporting] = useState(false);
  const [exportMsg, setExportMsg] = useState("");
  const [ctrlHeld, setCtrlHeld] = useState(false);
  const [hoveredFile, setHoveredFile] = useState<string | null>(null);

  // Enlarge only on Ctrl+hover: track the Ctrl/Meta key globally.
  useEffect(() => {
    const isCtrl = (e: KeyboardEvent) => e.key === "Control" || e.key === "Meta";
    const down = (e: KeyboardEvent) => {
      if (isCtrl(e)) setCtrlHeld(true);
    };
    const up = (e: KeyboardEvent) => {
      if (isCtrl(e)) setCtrlHeld(false);
    };
    const blur = () => setCtrlHeld(false);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoaded(false);
    setResolvedFolder(folder);
    (async () => {
      try {
        const res = await fetch(`/api/photos?folder=${encodeURIComponent(folder)}`);
        if (!res.ok) throw new Error(String(res.status));
        const data = await res.json();
        if (!cancelled) {
          setResolvedFolder(typeof data.folder === "string" ? data.folder : folder);
          setCategories(data.manifest?.categories ?? []);
          setLoaded(true);
        }
      } catch {
        if (!cancelled) {
          setCategories([]);
          setLoaded(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [folder, refreshToken]);

  if (!loaded) return null;

  const visible = categories
    .map((cat) => ({
      ...cat,
      images: cat.images.filter((img) => !hidden.has(img.file)),
    }))
    .filter((cat) => cat.images.length > 0);

  if (visible.length === 0) {
    return <p className="grid-empty">Нет фото — отметьте промты и нажмите «Скачать фото».</p>;
  }

  function hide(file: string) {
    setHidden((prev) => new Set(prev).add(file));
    setSelected((prev) => {
      const next = new Set(prev);
      next.delete(file);
      return next;
    });
  }

  function toggleSelect(file: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(file)) next.delete(file);
      else next.add(file);
      return next;
    });
  }

  function deleteSelected() {
    setHidden((prev) => {
      const next = new Set(prev);
      for (const f of selected) next.add(f);
      return next;
    });
    setSelected(new Set());
    setExportMsg("");
  }

  async function exportSelected() {
    if (selected.size === 0 || exporting) return;
    setExporting(true);
    setExportMsg("");
    try {
      const res = await fetch("/api/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folder: resolvedFolder, files: [...selected] }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body.ok === false) {
        setExportMsg(body.error || `Ошибка экспорта (код ${res.status})`);
        return;
      }
      setExportMsg(`Экспорт: ${body.count} фото → ${body.dest}`);
      setSelected(new Set());
    } catch (err) {
      setExportMsg(String(err));
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="photo-grid">
      <p className="grid-hint">Ctrl + наведение на фото — увеличить</p>
      {selected.size > 0 && (
        <div className="group-toolbar" role="toolbar" aria-label="Групповые операции">
          <span className="selected-count">Выбрано: {selected.size}</span>
          <button type="button" onClick={deleteSelected}>
            Удалить выбранные
          </button>
          <button type="button" onClick={() => void exportSelected()} disabled={exporting}>
            {exporting ? "Экспорт…" : "Экспорт в папку"}
          </button>
        </div>
      )}
      {exportMsg && <p className="export-msg">{exportMsg}</p>}
      {visible.map((cat) => (
        <section key={cat.slug}>
          <h3>{cat.label}</h3>
          <div className="photo-row">
            {cat.images.map((img) => {
              const enlarged = ctrlHeld && hoveredFile === img.file;
              return (
                <figure
                  key={img.file}
                  className={`photo-card${enlarged ? " enlarged" : ""}`}
                  onMouseEnter={() => setHoveredFile(img.file)}
                  onMouseLeave={() =>
                    setHoveredFile((h) => (h === img.file ? null : h))
                  }
                >
                  <div className="photo-rail">
                    <input
                      type="checkbox"
                      aria-label={`Выбрать ${img.title || img.file}`}
                      checked={selected.has(img.file)}
                      onChange={() => toggleSelect(img.file)}
                    />
                    <button
                      type="button"
                      className="photo-delete"
                      aria-label={`Удалить ${img.title || img.file}`}
                      onClick={() => hide(img.file)}
                    >
                      ×
                    </button>
                  </div>
                  <img
                    src={`/photos/${encodeURIComponent(resolvedFolder)}/${encodeURIComponent(img.file)}`}
                    alt={img.title || img.file}
                    loading="lazy"
                  />
                  <figcaption>{img.title}</figcaption>
                </figure>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
