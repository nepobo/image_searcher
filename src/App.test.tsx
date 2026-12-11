// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "fake-indexeddb/auto";
import App from "./App";
import {
  DEFAULT_PROMPTS,
  addAttraction,
  listAttractions,
  listPrompts,
  resetDbForTests,
} from "./db";

beforeEach(async () => {
  await resetDbForTests();
  // Default: no photo server in unit tests; PhotoGrid shows its empty state.
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: false, status: 404, json: async () => ({ error: "none" }) })),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  // jsdom here exposes localStorage only via window, not as a bare global.
  window.localStorage.clear();
});

it("shows saved attractions from storage", async () => {
  await addAttraction("Покхара");
  render(<App />);
  expect(await screen.findByText("Покхара")).toBeTruthy();
});

it("adds a new attraction through the form", async () => {
  render(<App />);
  fireEvent.change(screen.getByPlaceholderText("Название достопримечательности"), {
    target: { value: "Бодхгая" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Добавить" }));
  expect(await screen.findByText("Бодхгая")).toBeTruthy();
  const saved = await listAttractions();
  expect(saved.map((a) => a.name)).toContain("Бодхгая");
});

it("lists prompts for the selected attraction with checkboxes", async () => {
  await addAttraction("Покхара");
  render(<App />);
  fireEvent.click(await screen.findByText("Покхара"));
  for (const text of DEFAULT_PROMPTS) {
    expect(await screen.findByText(text)).toBeTruthy();
  }
  const boxes = screen.getAllByRole("checkbox");
  expect(boxes).toHaveLength(DEFAULT_PROMPTS.length);
  expect(boxes.every((b) => !(b as HTMLInputElement).checked)).toBe(true);
});

it("toggling a prompt checkbox persists the state", async () => {
  const attraction = await addAttraction("Покхара");
  render(<App />);
  fireEvent.click(await screen.findByText("Покхара"));
  const firstLabel = await screen.findByText(DEFAULT_PROMPTS[0]);
  fireEvent.click(screen.getAllByRole("checkbox")[0]);
  await waitFor(async () => {
    const prompts = await listPrompts(attraction.id);
    expect(prompts[0].checked).toBe(true);
  });
  expect(firstLabel).toBeTruthy();
});

it("saves a custom prompt added by the user", async () => {
  const attraction = await addAttraction("Покхара");
  render(<App />);
  fireEvent.click(await screen.findByText("Покхара"));
  fireEvent.change(screen.getByPlaceholderText("Новый промт"), {
    target: { value: "отражение в озере" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Добавить промт" }));
  expect(await screen.findByText("отражение в озере")).toBeTruthy();
  const prompts = await listPrompts(attraction.id);
  expect(prompts.map((p) => p.text)).toContain("отражение в озере");
});

it("renames an attraction through the UI", async () => {
  await addAttraction("Покхара");
  render(<App />);
  fireEvent.click(await screen.findByText("Покхара"));
  fireEvent.click(screen.getByRole("button", { name: "Переименовать" }));
  const input = screen.getByDisplayValue("Покхара");
  fireEvent.change(input, { target: { value: "Покхара, Непал" } });
  fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
  expect(await screen.findByText("Покхара, Непал")).toBeTruthy();
  const list = await listAttractions();
  expect(list[0].name).toBe("Покхара, Непал");
});

it("deletes an attraction through the UI", async () => {
  await addAttraction("Покхара");
  render(<App />);
  fireEvent.click(await screen.findByText("Покхара"));
  fireEvent.click(screen.getByRole("button", { name: "Удалить" }));
  await waitFor(() => {
    expect(screen.queryByText("Покхара")).toBeNull();
  });
  expect(await listAttractions()).toHaveLength(0);
});

it("downloads photos for checked prompts with the chosen N", async () => {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith("/api/download")) {
      return { ok: true, status: 200, json: async () => ({ ok: true, folder: "Покхара" }) };
    }
    return { ok: false, status: 404, json: async () => ({ error: "none" }) };
  });
  vi.stubGlobal("fetch", fetchMock);

  await addAttraction("Покхара");
  render(<App />);
  fireEvent.click(await screen.findByText("Покхара"));
  // check first prompt and wait until the UI state reflects it
  // (prompts load and persist through IndexedDB asynchronously)
  const boxes = await screen.findAllByRole("checkbox");
  fireEvent.click(boxes[0]);
  await waitFor(() => {
    const btn = screen.getByRole("button", { name: "Скачать фото" }) as HTMLButtonElement;
    expect(btn.disabled).toBe(false);
  });
  // set N
  fireEvent.change(screen.getByLabelText("Фото на тип"), { target: { value: "4" } });
  fireEvent.click(screen.getByRole("button", { name: "Скачать фото" }));

  await waitFor(() => {
    const call = fetchMock.mock.calls.find(([input]) => String(input).endsWith("/api/download"));
    expect(call).toBeTruthy();
    const body = JSON.parse(String(call![1]?.body));
    expect(body.query).toBe("Покхара");
    expect(body.perType).toBe(4);
    expect(body.prompts).toEqual(["Вид издалека"]);
  });
});

it("keeps the chosen N in settings after remount", async () => {
  await addAttraction("Покхара");
  const { unmount } = render(<App />);
  fireEvent.click(await screen.findByText("Покхара"));
  fireEvent.change(screen.getByLabelText("Фото на тип"), { target: { value: "7" } });
  unmount();
  render(<App />);
  fireEvent.click(await screen.findByText("Покхара"));
  expect((screen.getByLabelText("Фото на тип") as HTMLInputElement).value).toBe("7");
});

it("shows the downloader server status after the page loads", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes("/api/health")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true, server: "imagesearcher", script: true }),
        };
      }
      return { ok: false, status: 404, json: async () => ({ error: "none" }) };
    }),
  );
  render(<App />);
  expect(await screen.findByText(/Сервер скачивания: работает/)).toBeTruthy();
});

it("warns when the downloader server is unreachable", async () => {
  // The default beforeEach stub answers 404 to every request.
  render(<App />);
  expect(await screen.findByText(/Сервер скачивания: не отвечает/)).toBeTruthy();
});
