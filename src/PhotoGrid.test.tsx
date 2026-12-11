// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import PhotoGrid from "./PhotoGrid";

const MANIFEST = {
  query: "Покхара",
  categories: [
    {
      slug: "vid-izdaleka",
      label: "Вид издалека",
      images: [
        { file: "vid-izdaleka-01.jpg", title: "вид 1", view_type: "Вид издалека" },
        { file: "vid-izdaleka-02.jpg", title: "вид 2", view_type: "Вид издалека" },
      ],
    },
    {
      slug: "panorama",
      label: "Панорама",
      images: [{ file: "panorama-01.jpg", title: "панорама 1", view_type: "Панорама" }],
    },
  ],
};

function mockFetchOnce(payload: unknown, status = 200) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: status < 400,
      status,
      json: async () => payload,
    })),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

it("renders photos grouped by their prompt", async () => {
  mockFetchOnce({ folder: "Покхара", manifest: MANIFEST });
  render(<PhotoGrid folder="Покхара" refreshToken={0} />);
  expect(await screen.findByText("Вид издалека")).toBeTruthy();
  expect(screen.getByText("Панорама")).toBeTruthy();
  expect(screen.getAllByRole("img")).toHaveLength(3);
  // jsdom resolves img.src to an absolute URL; assert the raw attribute.
  expect(screen.getByAltText("вид 1").getAttribute("src")).toBe(
    "/photos/%D0%9F%D0%BE%D0%BA%D1%85%D0%B0%D1%80%D0%B0/vid-izdaleka-01.jpg",
  );
});

it("removes a photo from the screen when its delete button is clicked", async () => {
  mockFetchOnce({ folder: "Покхара", manifest: MANIFEST });
  render(<PhotoGrid folder="Покхара" refreshToken={0} />);
  await screen.findByAltText("вид 1");
  const before = screen.getAllByRole("img").length;
  fireEvent.click(screen.getByRole("button", { name: "Удалить вид 1" }));
  expect(screen.queryByAltText("вид 1")).toBeNull();
  expect(screen.getAllByRole("img")).toHaveLength(before - 1);
});

it("shows an empty state when the manifest is missing", async () => {
  mockFetchOnce({ error: "no manifest" }, 404);
  render(<PhotoGrid folder="Покхара" refreshToken={0} />);
  expect(await screen.findByText(/Нет фото/)).toBeTruthy();
  expect(screen.queryByRole("img")).toBeNull();
});

it("builds image URLs from the server-resolved folder, not the raw name", async () => {
  // The script sanitises names: "Pokhara in Nepal" -> "Pokhara-in-Nepal".
  // The manifest response carries the resolved folder; URLs must use it.
  mockFetchOnce({
    folder: "Pokhara-in-Nepal",
    manifest: {
      query: "Pokhara in Nepal",
      categories: [
        {
          slug: "obshchiy-plan",
          label: "Общий план",
          images: [
            { file: "obshchiy-plan-01.jpg", title: "trip", view_type: "Общий план" },
          ],
        },
      ],
    },
  });
  render(<PhotoGrid folder="Pokhara in Nepal" refreshToken={0} />);
  const img = await screen.findByRole("img");
  expect(img.getAttribute("src")).toBe("/photos/Pokhara-in-Nepal/obshchiy-plan-01.jpg");
});

it("has a checkbox on every photo and shows the group toolbar on selection", async () => {
  mockFetchOnce({ folder: "Покхара", manifest: MANIFEST });
  render(<PhotoGrid folder="Покхара" refreshToken={0} />);
  await screen.findByAltText("вид 1");
  // toolbar is hidden while nothing is selected
  expect(screen.queryByRole("button", { name: "Удалить выбранные" })).toBeNull();
  // one checkbox per photo, each labelled with its title
  expect(screen.getAllByRole("checkbox")).toHaveLength(3);
  fireEvent.click(screen.getByLabelText("Выбрать вид 1"));
  expect(screen.getByText("Выбрано: 1")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Удалить выбранные" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Экспорт в папку" })).toBeTruthy();
});

it("bulk-deletes only the selected photos", async () => {
  mockFetchOnce({ folder: "Покхара", manifest: MANIFEST });
  render(<PhotoGrid folder="Покхара" refreshToken={0} />);
  await screen.findByAltText("вид 1");
  fireEvent.click(screen.getByLabelText("Выбрать вид 1"));
  fireEvent.click(screen.getByLabelText("Выбрать панорама 1"));
  fireEvent.click(screen.getByRole("button", { name: "Удалить выбранные" }));
  expect(screen.queryByLabelText("Выбрать вид 1")).toBeNull();
  expect(screen.queryByLabelText("Выбрать панорама 1")).toBeNull();
  expect(screen.getByLabelText("Выбрать вид 2")).toBeTruthy();
  // selection is cleared, so the toolbar disappears
  expect(screen.queryByRole("button", { name: "Удалить выбранные" })).toBeNull();
});

it("enlarges a photo only while Ctrl is held and the card is hovered", async () => {
  mockFetchOnce({ folder: "Покхара", manifest: MANIFEST });
  render(<PhotoGrid folder="Покхара" refreshToken={0} />);
  const img = await screen.findByAltText("вид 1");
  const fig = img.closest("figure")!;
  // plain hover does nothing
  fireEvent.mouseEnter(fig);
  expect(fig.className).not.toContain("enlarged");
  // Ctrl down while hovering -> enlarged
  fireEvent.keyDown(window, { key: "Control" });
  expect(fig.className).toContain("enlarged");
  // Ctrl released -> back to thumbnail
  fireEvent.keyUp(window, { key: "Control" });
  expect(fig.className).not.toContain("enlarged");
  // Ctrl already held, then hover -> enlarged
  fireEvent.keyDown(window, { key: "Control" });
  fireEvent.mouseEnter(fig);
  expect(fig.className).toContain("enlarged");
  // leaving the card while Ctrl is held -> normal again
  fireEvent.mouseLeave(fig);
  expect(fig.className).not.toContain("enlarged");
  fireEvent.keyUp(window, { key: "Control" });
  // usage hint is shown
  expect(screen.getByText(/Ctrl/)).toBeTruthy();
});

it("exports the selected photos to the export folder", async () => {
  const calls: { url: string; body?: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.startsWith("/api/export")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true, count: 2, dest: "/home/nepobo/Mypr/ImageSearcher/exports/Покхара" }),
        };
      }
      return { ok: true, status: 200, json: async () => ({ folder: "Покхара", manifest: MANIFEST }) };
    }),
  );
  render(<PhotoGrid folder="Покхара" refreshToken={0} />);
  await screen.findByAltText("вид 1");
  fireEvent.click(screen.getByLabelText("Выбрать вид 1"));
  fireEvent.click(screen.getByLabelText("Выбрать вид 2"));
  fireEvent.click(screen.getByRole("button", { name: "Экспорт в папку" }));
  expect(await screen.findByText(/Экспорт: 2 фото/)).toBeTruthy();
  const exportCall = calls.find((c) => c.url.startsWith("/api/export"));
  expect(exportCall?.body).toEqual({
    folder: "Покхара",
    files: ["vid-izdaleka-01.jpg", "vid-izdaleka-02.jpg"],
  });
  // selection cleared after a successful export
  expect(screen.queryByText("Выбрано: 2")).toBeNull();
});
