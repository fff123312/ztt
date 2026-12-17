"""Validate 人民日报精读 notes and build the offline reader and markdown archive.

Usage:
    python scripts/build.py          # validate + write index.html, data/library.json and notes/*.md
    python scripts/build.py --check  # validate only

One JSON file = one article. A date may have several articles; the file stem is
the stable article id used by the reader and for storing the user's own marks.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from datetime import date as date_cls, datetime
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
NOTES_DIR = ROOT / "notes"
ASSETS_DIR = ROOT / "assets"
DATA_DIR = ROOT / "data"

WEEKDAYS = ("星期一", "星期二", "星期三", "星期四", "星期五", "星期六", "星期日")


class NoteError(ValueError):
    pass


def require_text(value: Any, where: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise NoteError(f"{where} 不能为空")
    return value.strip()


def overlaps(a: tuple[int, int], b: tuple[int, int]) -> bool:
    return a[0] < b[1] and a[1] > b[0]


def contains(outer: tuple[int, int], inner: tuple[int, int]) -> bool:
    return outer[0] <= inner[0] and inner[1] <= outer[1]


def validate_note(note: dict[str, Any], source: str) -> None:
    if not isinstance(note, dict):
        raise NoteError(f"{source}: 顶层必须是对象")
    for key in (
        "date",
        "title",
        "author",
        "page",
        "column",
        "url",
        "field",
        "lead",
        "summary",
        "main_idea",
        "attitude",
        "paragraphs",
        "structure",
        "vocabulary",
        "sentences",
        "questions",
    ):
        if key not in note:
            raise NoteError(f"{source}: 缺少字段 {key}")
    try:
        date_cls.fromisoformat(note["date"])
    except (TypeError, ValueError) as exc:
        raise NoteError(f"{source}: date 必须是 YYYY-MM-DD") from exc
    require_text(note["title"], f"{source}: title")
    require_text(note["author"], f"{source}: author")
    require_text(note["page"], f"{source}: page")
    require_text(note["column"], f"{source}: column")
    require_text(note["url"], f"{source}: url")
    require_text(note["field"], f"{source}: field")
    require_text(note["lead"], f"{source}: lead")
    require_text(note["summary"], f"{source}: summary")
    require_text(note["main_idea"], f"{source}: main_idea")
    require_text(note["attitude"], f"{source}: attitude")
    if "subtitle" in note and not isinstance(note["subtitle"], str):
        raise NoteError(f"{source}: subtitle 必须是字符串")
    if "tags" in note:
        if not isinstance(note["tags"], list) or any(
            not isinstance(tag, str) for tag in note["tags"]
        ):
            raise NoteError(f"{source}: tags 必须是字符串数组")
    if "order" in note:
        if isinstance(note["order"], bool) or not isinstance(note["order"], int):
            raise NoteError(f"{source}: order 必须是整数")

    paragraphs = note["paragraphs"]
    if not isinstance(paragraphs, list) or not paragraphs:
        raise NoteError(f"{source}: paragraphs 必须是非空数组")
    for i, para in enumerate(paragraphs, 1):
        if not isinstance(para, str) or not para.strip():
            raise NoteError(f"{source}: 第 {i} 段为空")
    full_text = "\n".join(paragraphs)

    if not isinstance(note["structure"], list) or not note["structure"]:
        raise NoteError(f"{source}: structure 必须是非空数组")
    for i, item in enumerate(note["structure"], 1):
        if not isinstance(item, dict):
            raise NoteError(f"{source}: structure[{i}] 必须是对象")
        for key in ("part", "paragraphs", "point"):
            require_text(item.get(key), f"{source}: structure[{i}].{key}")

    vocab_ids: set[str] = set()
    words: list[tuple[str, str]] = []
    for i, item in enumerate(note["vocabulary"], 1):
        if not isinstance(item, dict):
            raise NoteError(f"{source}: vocabulary[{i}] 必须是对象")
        vid = require_text(item.get("id"), f"{source}: vocabulary[{i}].id")
        if vid in vocab_ids:
            raise NoteError(f"{source}: 词语 id 重复: {vid}")
        vocab_ids.add(vid)
        word = require_text(item.get("word"), f"{source}: vocabulary[{i}].word")
        if word not in full_text:
            raise NoteError(f"{source}: 词语在原文中找不到: {word}")
        for key in ("pinyin", "kind", "sense", "in_text", "exam", "near", "collocation"):
            require_text(item.get(key), f"{source}: vocabulary[{i}].{key}")
        words.append((vid, word))

    sentence_ids: set[str] = set()
    sentences: list[tuple[str, str]] = []
    for i, item in enumerate(note["sentences"], 1):
        if not isinstance(item, dict):
            raise NoteError(f"{source}: sentences[{i}] 必须是对象")
        sid = require_text(item.get("id"), f"{source}: sentences[{i}].id")
        if sid in sentence_ids:
            raise NoteError(f"{source}: 关键句 id 重复: {sid}")
        sentence_ids.add(sid)
        text = require_text(item.get("text"), f"{source}: sentences[{i}].text")
        for key in ("role", "analysis", "exam"):
            require_text(item.get(key), f"{source}: sentences[{i}].{key}")
        occurrences = [p for p in paragraphs if text in p]
        if len(occurrences) != 1:
            raise NoteError(
                f"{source}: 关键句必须在唯一一段中完整出现且恰好出现一次: {text}"
            )
        if full_text.count(text) != 1:
            raise NoteError(f"{source}: 关键句在原文中不唯一: {text}")
        sentences.append((sid, text))

    if not isinstance(note["questions"], list) or not note["questions"]:
        raise NoteError(f"{source}: questions 必须是非空数组")
    for i, item in enumerate(note["questions"], 1):
        if not isinstance(item, dict):
            raise NoteError(f"{source}: questions[{i}] 必须是对象")
        require_text(item.get("type"), f"{source}: questions[{i}].type")
        require_text(item.get("stem"), f"{source}: questions[{i}].stem")
        require_text(item.get("explanation"), f"{source}: questions[{i}].explanation")
        options = item.get("options")
        if not isinstance(options, list) or len(options) != 4:
            raise NoteError(f"{source}: questions[{i}] 必须有 4 个选项")
        for j, option in enumerate(options):
            require_text(option, f"{source}: questions[{i}].options[{j}]")
        answer = require_text(item.get("answer"), f"{source}: questions[{i}].answer")
        if answer not in {"A", "B", "C", "D"}:
            raise NoteError(f"{source}: questions[{i}].answer 必须是 A/B/C/D")

    # 标记必须能组成一棵嵌套树：两个区间只能不相交或互相包含。
    word_ranges: list[tuple[str, int, int]] = []
    for vid, word in words:
        start = 0
        while True:
            idx = full_text.find(word, start)
            if idx < 0:
                break
            word_ranges.append((vid, idx, idx + len(word)))
            start = idx + 1
    word_ranges.sort(key=lambda x: (x[1], x[2]))
    for prev, cur in zip(word_ranges, word_ranges[1:]):
        if cur[1] < prev[2]:
            raise NoteError(f"{source}: 词语标记重叠: {prev[0]} 与 {cur[0]}")

    sentence_ranges: list[tuple[str, int, int]] = []
    for sid, text in sentences:
        idx = full_text.index(text)
        sentence_ranges.append((sid, idx, idx + len(text)))
    for i, (sid_a, start_a, end_a) in enumerate(sentence_ranges):
        for sid_b, start_b, end_b in sentence_ranges[i + 1 :]:
            a, b = (start_a, end_a), (start_b, end_b)
            if overlaps(a, b) and not (contains(a, b) or contains(b, a)):
                raise NoteError(f"{source}: 关键句交叉: {sid_a} 与 {sid_b}")

    for vid, w_start, w_end in word_ranges:
        for sid, s_start, s_end in sentence_ranges:
            word_range = (w_start, w_end)
            sentence_range = (s_start, s_end)
            if overlaps(word_range, sentence_range) and not contains(
                sentence_range, word_range
            ):
                raise NoteError(
                    f"{source}: 词语 {vid} 跨越关键句 {sid} 的边界，无法嵌套标记"
                )


def markdown_for(note: dict[str, Any]) -> str:
    number = len(re.findall(r"\S", "".join(note["paragraphs"])))
    reading_minutes = max(1, (number + 499) // 500)
    date_obj = date_cls.fromisoformat(note["date"])
    page = str(note["page"]).zfill(2)
    lines: list[str] = [
        f"# {note['title']}",
        "",
        f"> 人民日报 · {date_obj.year}年{date_obj.month}月{date_obj.day}日 "
        f"{WEEKDAYS[date_obj.weekday()]} · {page}版 · {note['column']} · "
        f"领域：{note['field']} · 作者：{note['author']}",
        f"> 原文链接：{note['url']}",
        f"> 导读：{note['lead']}",
        "",
        "## 主旨",
        "",
        note["summary"],
        "",
        f"**作者态度**：{note['attitude']}",
        "",
        f"**一句话抓手**：{note['main_idea']}",
        "",
        "## 行文脉络",
        "",
    ]
    for item in note["structure"]:
        lines.append(
            f"- **{item['part']}**（{item['paragraphs']}）：{item['point']}"
        )
    lines += ["", "## 原文", ""]
    for para in note["paragraphs"]:
        lines += [para, ""]
    lines += ["## 常考词语", ""]
    for item in note["vocabulary"]:
        lines.append(
            f"- **{item['word']}**（{item['pinyin']}）｜{item['kind']}"
        )
        lines.append(f"  - 文中义：{item['sense']}")
        lines.append(f"  - 在文中：{item['in_text']}")
        lines.append(f"  - 考查点：{item['exam']}")
        lines.append(f"  - 近义：{item['near']}｜搭配：{item['collocation']}")
    lines += ["", "## 关键句", ""]
    for idx, item in enumerate(note["sentences"], 1):
        lines += [
            f"### {idx}. {item['text']}",
            "",
            f"- **作用**：{item['role']}",
            f"- **解析**：{item['analysis']}",
            f"- **考场提示**：{item['exam']}",
            "",
        ]
    lines += ["## 模拟题", ""]
    for idx, item in enumerate(note["questions"], 1):
        lines += [
            f"### Q{idx}（{item['type']}）",
            "",
            item["stem"],
            "",
        ]
        for option in item["options"]:
            lines.append(f"- {option}")
        lines += [
            "",
            f"**答案：{item['answer']}**",
            "",
            item["explanation"],
            "",
        ]
    lines += [
        "---",
        "",
        f"*约 {number} 字，预计阅读 {reading_minutes} 分钟。*",
        "",
    ]
    return "\n".join(lines)


def load_files() -> list[dict[str, Any]]:
    if not NOTES_DIR.is_dir():
        raise NoteError(f"找不到 notes 目录: {NOTES_DIR}")
    files = sorted(
        p for p in NOTES_DIR.glob("*.json") if not p.name.startswith("_")
    )
    if not files:
        raise NoteError("notes 目录里还没有文章 JSON")
    notes: list[dict[str, Any]] = []
    seen_titles: set[tuple[str, str]] = set()
    for path in files:
        try:
            data = json.loads(path.read_text(encoding="utf-8-sig"))
        except json.JSONDecodeError as exc:
            raise NoteError(f"{path.name}: JSON 解析失败: {exc}") from exc
        validate_note(data, path.name)
        key = (data["date"], data["title"])
        if key in seen_titles:
            raise NoteError(f"同一天出现重复标题: {data['title']}")
        seen_titles.add(key)
        note = dict(data)
        note["id"] = path.stem
        note.setdefault("order", 0)
        notes.append(note)
    # 日期倒序；同一天按 order 正序；再按文件名，保证顺序稳定。
    notes.sort(key=lambda n: n["id"])
    notes.sort(key=lambda n: n["order"])
    notes.sort(key=lambda n: n["date"], reverse=True)
    return notes


def build_note(note: dict[str, Any]) -> dict[str, Any]:
    char_count = len(re.sub(r"\s+", "", "".join(note["paragraphs"])))
    date_obj = date_cls.fromisoformat(note["date"])
    built = dict(note)
    built.update(
        {
            "weekday": WEEKDAYS[date_obj.weekday()],
            "md_path": "notes/" + note["id"] + ".md",
            "stats": {
                "char_count": char_count,
                "reading_minutes": max(1, (char_count + 499) // 500),
                "vocab_count": len(note["vocabulary"]),
                "sentence_count": len(note["sentences"]),
                "question_count": len(note["questions"]),
            },
        }
    )
    return built


def build(check_only: bool = False) -> None:
    notes = load_files()
    built = [build_note(note) for note in notes]
    total_chars = sum(n["stats"]["char_count"] for n in built)
    if check_only:
        print(
            "校验通过："
            f"{len(built)} 篇文章，{len({n['date'] for n in built})} 天，"
            f"{total_chars} 字，"
            f"{sum(n['stats']['vocab_count'] for n in built)} 个词语，"
            f"{sum(n['stats']['sentence_count'] for n in built)} 个关键句，"
            f"{sum(n['stats']['question_count'] for n in built)} 道题"
        )
        return

    shell = (ASSETS_DIR / "shell.html").read_text(encoding="utf-8")
    css = (ASSETS_DIR / "reader.css").read_text(encoding="utf-8")
    word_js = (ASSETS_DIR / "word.js").read_text(encoding="utf-8")
    js = (ASSETS_DIR / "reader.js").read_text(encoding="utf-8")
    generated_at = datetime.now().astimezone().isoformat(timespec="seconds")
    payload_dict = {"generated_at": generated_at, "notes": built}
    payload = json.dumps(payload_dict, ensure_ascii=False, indent=2)
    payload = (
        payload.replace("</", "<\\/")
        .replace("\u2028", "\\u2028")
        .replace("\u2029", "\\u2029")
    )
    html = shell
    html = html.replace("__CSS__", css)
    html = html.replace("__WORD_JS__", word_js)
    html = html.replace("__JS__", js)
    html = html.replace("__DATA__", payload)
    html = html.replace("__COUNT__", str(len(built)))
    (ROOT / "index.html").write_text(html, encoding="utf-8")

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    (DATA_DIR / "library.json").write_text(
        json.dumps(payload_dict, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    for note in built:
        (NOTES_DIR / f"{note['id']}.md").write_text(
            markdown_for(note), encoding="utf-8"
        )

    print(
        f"已生成 index.html、data/library.json 和 {len(built)} 篇 Markdown："
        f"{len(built)} 篇文章 / {len({n['date'] for n in built})} 天 / "
        f"{total_chars} 字 / "
        f"{sum(n['stats']['vocab_count'] for n in built)} 个词语 / "
        f"{sum(n['stats']['sentence_count'] for n in built)} 个关键句 / "
        f"{sum(n['stats']['question_count'] for n in built)} 道题"
    )


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="构建人民日报精读")
    parser.add_argument("--check", action="store_true", help="只校验，不写文件")
    args = parser.parse_args()
    try:
        build(check_only=args.check)
    except NoteError as exc:
        print(f"构建失败：{exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
