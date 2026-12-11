import { FormEvent, useCallback, useEffect, useState } from "react";
import {
  addAttraction,
  addPrompt,
  deleteAttraction,
  listAttractions,
  listPrompts,
  renameAttraction,
  togglePrompt,
} from "./db";
import PhotoGrid from "./PhotoGrid";
import type { Attraction, Prompt } from "./types";

const PER_TYPE_KEY = "imagesearcher.perType";
const DEFAULT_PER_TYPE = 10;

type ServerState = "checking" | "online" | "offline";

function readPerType(): number {
  const raw = window.localStorage.getItem(PER_TYPE_KEY);
  const n = raw ? Number(raw) : NaN;
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_PER_TYPE;
}

export default function App() {
  const [attractions, setAttractions] = useState<Attraction[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [prompts, setPrompts] = useState<Prompt[]>([]);
  const [newAttraction, setNewAttraction] = useState("");
  const [newPrompt, setNewPrompt] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [perType, setPerType] = useState<number>(readPerType);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState("");
  const [gridToken, setGridToken] = useState(0);
  const [serverState, setServerState] = useState<ServerState>("checking");
  const [serverScript, setServerScript] = useState(true);

  // Status is checked on every page load so a reload shows whether the
  // downloader process is running behind the vite proxy.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/health");
        const body = await res.json();
        if (cancelled) return;
        if (res.ok && body.ok) {
          setServerState("online");
          setServerScript(body.script !== false);
        } else {
          setServerState("offline");
        }
      } catch {
        if (!cancelled) setServerState("offline");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const reloadAttractions = useCallback(async () => {
    setAttractions(await listAttractions());
  }, []);

  const reloadPrompts = useCallback(async (id: string | null) => {
    setPrompts(id ? await listPrompts(id) : []);
  }, []);

  useEffect(() => {
    void reloadAttractions();
  }, [reloadAttractions]);

  useEffect(() => {
    void reloadPrompts(selectedId);
  }, [selectedId, reloadPrompts]);

  async function handleAddAttraction(event: FormEvent) {
    event.preventDefault();
    const name = newAttraction.trim();
    if (!name) return;
    const attraction = await addAttraction(name);
    setNewAttraction("");
    await reloadAttractions();
    setSelectedId(attraction.id);
  }

  async function handleAddPrompt(event: FormEvent) {
    event.preventDefault();
    if (!selectedId) return;
    const text = newPrompt.trim();
    if (!text) return;
    await addPrompt(selectedId, text);
    setNewPrompt("");
    await reloadPrompts(selectedId);
  }

  async function handleToggle(promptId: string) {
    await togglePrompt(promptId);
    if (selectedId) await reloadPrompts(selectedId);
  }

  function startRename() {
    if (!selected) return;
    setRenameValue(selected.name);
    setRenaming(true);
  }

  async function handleSaveRename(event: FormEvent) {
    event.preventDefault();
    if (!selectedId) return;
    const name = renameValue.trim();
    if (!name) return;
    await renameAttraction(selectedId, name);
    setRenaming(false);
    await reloadAttractions();
  }

  async function handleDelete() {
    if (!selectedId) return;
    await deleteAttraction(selectedId);
    setSelectedId(null);
    setRenaming(false);
    await reloadAttractions();
  }

  function changePerType(value: string) {
    const n = Number(value);
    if (Number.isFinite(n) && n > 0) {
      setPerType(n);
      window.localStorage.setItem(PER_TYPE_KEY, String(n));
    }
  }

  async function handleDownload() {
    if (!selected || downloading) return;
    const checked = prompts.filter((p) => p.checked).map((p) => p.text);
    if (checked.length === 0) {
      setDownloadError("Отметьте хотя бы один промт.");
      return;
    }
    setDownloading(true);
    setDownloadError("");
    try {
      const res = await fetch("/api/download", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: selected.name,
          folder: selected.name,
          prompts: checked,
          perType,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body.ok === false) {
        setDownloadError(body.log || body.error || `Ошибка скачивания (код ${res.status})`);
        return;
      }
      setGridToken((t) => t + 1);
    } catch (err) {
      setDownloadError(String(err));
    } finally {
      setDownloading(false);
    }
  }

  const selected = attractions.find((a) => a.id === selectedId);
  const checkedCount = prompts.filter((p) => p.checked).length;

  return (
    <main>
      <h1>ImageSearcher</h1>
      <p className={`server-status server-${serverState}`}>
        {serverState === "checking" && "Сервер скачивания: проверка…"}
        {serverState === "online" &&
          `Сервер скачивания: работает${serverScript ? "" : " (скрипт не найден)"}`}
        {serverState === "offline" &&
          "Сервер скачивания: не отвечает — запусти `node server/index.mjs 8790`"}
      </p>

      <form onSubmit={handleAddAttraction}>
        <input
          placeholder="Название достопримечательности"
          value={newAttraction}
          onChange={(e) => setNewAttraction(e.target.value)}
        />
        <button type="submit">Добавить</button>
      </form>

      <ul>
        {attractions.map((a) => (
          <li key={a.id}>
            <button type="button" onClick={() => setSelectedId(a.id)}>
              {a.name}
            </button>
          </li>
        ))}
      </ul>

      {selected && (
        <section>
          <h2>Промты: {selected.name}</h2>
          {renaming ? (
            <form onSubmit={handleSaveRename}>
              <input
                aria-label="Новое название"
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
              />
              <button type="submit">Сохранить</button>
            </form>
          ) : (
            <div>
              <button type="button" onClick={startRename}>
                Переименовать
              </button>
              <button type="button" onClick={() => void handleDelete()}>
                Удалить
              </button>
            </div>
          )}
          <ul>
            {prompts.map((p) => (
              <li key={p.id}>
                <label>
                  <input
                    type="checkbox"
                    checked={p.checked}
                    onChange={() => void handleToggle(p.id)}
                  />
                  {p.text}
                </label>
              </li>
            ))}
          </ul>
          <form onSubmit={handleAddPrompt}>
            <input
              placeholder="Новый промт"
              value={newPrompt}
              onChange={(e) => setNewPrompt(e.target.value)}
            />
            <button type="submit">Добавить промт</button>
          </form>

          <div className="download-bar">
            <label>
              Фото на тип{" "}
              <input
                aria-label="Фото на тип"
                type="number"
                min={1}
                max={100}
                value={perType}
                onChange={(e) => changePerType(e.target.value)}
              />
            </label>
            <button
              type="button"
              onClick={() => void handleDownload()}
              disabled={downloading || checkedCount === 0}
            >
              {downloading ? "Скачивание…" : "Скачать фото"}
            </button>
            {checkedCount === 0 && (
              <span className="hint">Отметьте промты галочками</span>
            )}
          </div>
          {downloadError && <p className="error">{downloadError}</p>}

          <PhotoGrid folder={selected.name} refreshToken={gridToken} />
        </section>
      )}
    </main>
  );
}
