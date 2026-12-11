import { beforeEach, expect, it } from "vitest";
import "fake-indexeddb/auto";
import {
  DEFAULT_PROMPTS,
  addAttraction,
  addPrompt,
  deleteAttraction,
  listAttractions,
  listPrompts,
  renameAttraction,
  resetDbForTests,
  togglePrompt,
} from "./db";

beforeEach(async () => {
  // Each test starts from a clean IndexedDB.
  await resetDbForTests();
});

it("stores an attraction and lists it back", async () => {
  await addAttraction("Покхара");
  const list = await listAttractions();
  expect(list).toHaveLength(1);
  expect(list[0].name).toBe("Покхара");
});

it("orders attractions by creation order and keeps that order on reload", async () => {
  await addAttraction("Покхара");
  await addAttraction("Бодхгая");
  const list = await listAttractions();
  expect(list.map((a) => a.name)).toEqual(["Покхара", "Бодхгая"]);
  expect(list.map((a) => a.order)).toEqual([0, 1]);
});

it("seeds the default prompt template for a new attraction", async () => {
  const attraction = await addAttraction("Покхара");
  const prompts = await listPrompts(attraction.id);
  expect(prompts.map((p) => p.text)).toEqual(DEFAULT_PROMPTS);
  expect(prompts.every((p) => p.checked === false)).toBe(true);
});

it("toggles a prompt and keeps the new state", async () => {
  const attraction = await addAttraction("Покхара");
  const [first] = await listPrompts(attraction.id);
  await togglePrompt(first.id);
  const after = await listPrompts(attraction.id);
  expect(after[0].checked).toBe(true);
  await togglePrompt(first.id);
  expect((await listPrompts(attraction.id))[0].checked).toBe(false);
});

it("adds a custom prompt to an attraction", async () => {
  const attraction = await addAttraction("Покхара");
  await addPrompt(attraction.id, "отражение в озере");
  const prompts = await listPrompts(attraction.id);
  expect(prompts.map((p) => p.text)).toContain("отражение в озере");
});

it("renames an attraction", async () => {
  const attraction = await addAttraction("Покхара");
  await renameAttraction(attraction.id, "Покхара, Непал");
  const list = await listAttractions();
  expect(list[0].name).toBe("Покхара, Непал");
});

it("deletes an attraction together with its prompts", async () => {
  const attraction = await addAttraction("Покхара");
  await deleteAttraction(attraction.id);
  expect(await listAttractions()).toHaveLength(0);
  expect(await listPrompts(attraction.id)).toHaveLength(0);
});
