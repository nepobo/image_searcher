import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

from yandex_image_downloader import (
    build_category_queries,
    load_prompts,
    slugify,
)


class PromptsFromFileTests(unittest.TestCase):
    def _write(self, data) -> Path:
        tmp = tempfile.NamedTemporaryFile(
            "w", suffix=".json", delete=False, encoding="utf-8"
        )
        json.dump(data, tmp, ensure_ascii=False)
        tmp.close()
        self.addCleanup(Path(tmp.name).unlink)
        return Path(tmp.name)

    def test_load_prompts_reads_prompts_and_settings(self):
        path = self._write({
            "attraction": "Покхара",
            "folder": "Покхара",
            "per_type": 10,
            "prompts": ["Вид издалека", "Панорама"],
        })
        data = load_prompts(path)
        self.assertEqual(data["prompts"], ["Вид издалека", "Панорама"])
        self.assertEqual(data["per_type"], 10)
        self.assertEqual(data["folder"], "Покхара")

    def test_load_prompts_rejects_empty_list(self):
        path = self._write({"prompts": []})
        with self.assertRaises(ValueError):
            load_prompts(path)

    def test_load_prompts_strips_blank_entries(self):
        path = self._write({"prompts": ["  ", "Панорама", ""]})
        data = load_prompts(path)
        self.assertEqual(data["prompts"], ["Панорама"])

    def test_slugify_transliterates_cyrillic(self):
        self.assertEqual(slugify("Вид издалека"), "vid-izdaleka")
        self.assertEqual(slugify("Общий план"), "obshchiy-plan")

    def test_slugify_keeps_latin_and_drops_junk(self):
        self.assertEqual(slugify("drone view!"), "drone-view")
        self.assertEqual(slugify("Мелкие детали"), "melkie-detali")

    def test_safe_folder_name_strips_commas_like_the_server(self):
        from yandex_image_downloader import safe_folder_name

        self.assertEqual(safe_folder_name("Покхара, Непал"), "Покхара-Непал")
        self.assertEqual(safe_folder_name("../etc"), "etc")
        self.assertEqual(safe_folder_name(""), "photo-search")

    def test_build_category_queries_uses_given_prompts(self):
        groups = build_category_queries(
            "Покхара", prompts=["Вид издалека", "Панорама"]
        )
        self.assertEqual([g["slug"] for g in groups], ["vid-izdaleka", "panorama"])
        self.assertEqual([g["label"] for g in groups], ["Вид издалека", "Панорама"])
        self.assertEqual(groups[0]["queries"], ["Покхара Вид издалека"])

    def test_build_category_queries_falls_back_to_defaults(self):
        groups = build_category_queries("Покхара")
        self.assertEqual(len(groups), 7)
        self.assertEqual(groups[0]["slug"], "distant")

    def test_build_category_queries_dedupes_equal_slugs(self):
        groups = build_category_queries("X", prompts=["Панорама", "Панорама!"])
        self.assertEqual(len(groups), 2)
        self.assertNotEqual(groups[0]["slug"], groups[1]["slug"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
