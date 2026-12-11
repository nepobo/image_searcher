import { del, get, set } from "idb-keyval";
import type { Attraction, Prompt } from "./types";

const ATTRACTIONS_KEY = "attractions";
const PROMPTS_KEY = "prompts";

/** Seed template for a newly created attraction (plan §4). */
export const DEFAULT_PROMPTS: readonly string[] = [
  "Вид издалека",
  "Общий план",
  "Мелкие детали",
  "Панорама",
  "С людьми",
  "С животными",
  "Вид с дрона",
];

let seq = 0;
function uid(): string {
  seq += 1;
  return `${Date.now().toString(36)}-${seq.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

async function readAll<T>(key: string): Promise<T[]> {
  return ((await get<T[]>(key)) ?? []) as T[];
}

async function writeAll<T>(key: string, items: T[]): Promise<void> {
  await set(key, items);
}

export async function listAttractions(): Promise<Attraction[]> {
  const list = await readAll<Attraction>(ATTRACTIONS_KEY);
  return [...list].sort((a, b) => a.order - b.order);
}

export async function addAttraction(name: string): Promise<Attraction> {
  const list = await readAll<Attraction>(ATTRACTIONS_KEY);
  const nextOrder = list.reduce((max, a) => Math.max(max, a.order), -1) + 1;
  const attraction: Attraction = {
    id: uid(),
    name,
    order: nextOrder,
    createdAt: Date.now(),
  };
  await writeAll(ATTRACTIONS_KEY, [...list, attraction]);

  const prompts: Prompt[] = DEFAULT_PROMPTS.map((text, index) => ({
    id: uid(),
    attractionId: attraction.id,
    text,
    checked: false,
    order: index,
  }));
  const existingPrompts = await readAll<Prompt>(PROMPTS_KEY);
  await writeAll(PROMPTS_KEY, [...existingPrompts, ...prompts]);
  return attraction;
}

export async function renameAttraction(id: string, name: string): Promise<void> {
  const list = await readAll<Attraction>(ATTRACTIONS_KEY);
  await writeAll(
    ATTRACTIONS_KEY,
    list.map((a) => (a.id === id ? { ...a, name } : a)),
  );
}

export async function deleteAttraction(id: string): Promise<void> {
  const list = await readAll<Attraction>(ATTRACTIONS_KEY);
  await writeAll(
    ATTRACTIONS_KEY,
    list.filter((a) => a.id !== id),
  );
  const prompts = await readAll<Prompt>(PROMPTS_KEY);
  await writeAll(
    PROMPTS_KEY,
    prompts.filter((p) => p.attractionId !== id),
  );
}

export async function listPrompts(attractionId: string): Promise<Prompt[]> {
  const prompts = await readAll<Prompt>(PROMPTS_KEY);
  return prompts
    .filter((p) => p.attractionId === attractionId)
    .sort((a, b) => a.order - b.order);
}

export async function addPrompt(attractionId: string, text: string): Promise<Prompt> {
  const prompts = await readAll<Prompt>(PROMPTS_KEY);
  const forAttraction = prompts.filter((p) => p.attractionId === attractionId);
  const nextOrder = forAttraction.reduce((max, p) => Math.max(max, p.order), -1) + 1;
  const prompt: Prompt = {
    id: uid(),
    attractionId,
    text,
    checked: false,
    order: nextOrder,
  };
  await writeAll(PROMPTS_KEY, [...prompts, prompt]);
  return prompt;
}

export async function togglePrompt(id: string): Promise<void> {
  const prompts = await readAll<Prompt>(PROMPTS_KEY);
  await writeAll(
    PROMPTS_KEY,
    prompts.map((p) => (p.id === id ? { ...p, checked: !p.checked } : p)),
  );
}

/** Clear all storage. Used by tests between cases. */
export async function resetDbForTests(): Promise<void> {
  await del(ATTRACTIONS_KEY);
  await del(PROMPTS_KEY);
}
