#!/usr/bin/env python3
"""抓取、列出并抽取《人民日报》当日文章。

只依赖标准库 + lxml。设计给「人民日报每日精读」自动化任务使用。

用法：
  python rmrb.py list [--date 2026-12-17] [--pages 01,02,03,04,05,07,09,11,13,15,17,20]
  python rmrb.py extract <文章链接>
"""
from __future__ import annotations

import argparse
import concurrent.futures
import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta
from typing import Any

from lxml import html

sys.stdout.reconfigure(encoding="utf-8")
sys.stderr.reconfigure(encoding="utf-8")

PAPER_ROOT = "https://paper.people.com.cn/rmrb/pc"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"
DEFAULT_PAGES = "01,02,03,04,05,06,07,09,10,11,13,15,17,20"
TOP_COLUMNS = (
    "人民时评",
    "人民锐评",
    "金台随笔",
    "暖闻热评",
    "和音",
    "民生观",
    "青年观",
    "经济时评",
    "每周经济评论",
    "一线行走",
    "大家谈",
    "今日谈",
    "人民论坛",
)
SKIP_TITLE_PATTERNS = (
    "本版责编",
    "图片报道",
    "广告",
    "声明",
    "启事",
    "招租",
    "招标",
    "版权",
    "新华社受权",
    "导读",
)
COLUMN_HINTS = TOP_COLUMNS + (
    "纵横",
    "评论员",
    "新语",
    "短评",
    "微评",
    "快评",
    "思想纵横",
    "学苑论衡",
    "专论",
    "今日谈",
)


def now_cn() -> datetime:
    try:
        from zoneinfo import ZoneInfo
        return datetime.now(ZoneInfo("Asia/Shanghai"))
    except Exception:
        return datetime.utcnow() + timedelta(hours=8)


def fetch(url: str, retries: int = 2, timeout: int = 30) -> str:
    last: Exception | None = None
    for attempt in range(retries + 1):
        try:
            req = urllib.request.Request(
                url,
                headers={
                    "User-Agent": UA,
                    "Accept": "text/html,application/xhtml+xml",
                    "Accept-Language": "zh-CN,zh;q=0.9",
                },
            )
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                data = resp.read()
            return data.decode("utf-8", "replace")
        except Exception as exc:  # noqa: BLE001
            last = exc
            if attempt < retries:
                time.sleep(1.2 * (attempt + 1))
    raise RuntimeError(f"抓取失败：{url}（{last}）")


def clean_text(value: str) -> str:
    value = (
        value.replace("\u3000", " ")
        .replace("\xa0", " ")
        .replace("\u200b", "")
        .replace("\ufeff", "")
    )
    value = re.sub(r"\s+", " ", value)
    return value.strip()


def strip_fragment(fragment: str) -> str:
    if not fragment:
        return ""
    try:
        node = html.fromstring(f"<div>{fragment}</div>")
        return clean_text("".join(node.itertext()))
    except Exception:
        return clean_text(re.sub(r"<[^>]+>", " ", fragment))


def enpproperty(raw: str) -> dict[str, str]:
    # 人民日报的页面偶尔会把结束标签写成 `/enpproperty-->`（缺少 `<`），两种都兼容。
    match = re.search(
        r"<!--\s*enpproperty(.*?)(?:<)?/enpproperty\s*-->", raw, re.S | re.I
    )
    if not match:
        return {}
    block = match.group(1)
    out: dict[str, str] = {}
    for name in (
        "title",
        "author",
        "subtitle",
        "introtitle",
        "keyword",
        "date",
        "paperarticleid",
        "url",
    ):
        found = re.search(rf"<{name}>(.*?)</{name}>", block, re.S | re.I)
        if found:
            out[name] = strip_fragment(found.group(1))
    return out


def split_column(title: str) -> tuple[str, str]:
    match = re.search(r"（([^（）]{2,20})）\s*$", title)
    if match:
        inner = match.group(1)
        if any(hint in inner for hint in COLUMN_HINTS):
            return title[: match.start()].strip(), inner
    return title, ""


def date_from_url(url: str) -> str | None:
    match = re.search(r"/content/(\d{4})(\d{2})/(\d{2})/", url)
    if not match:
        return None
    y, m, d = match.groups()
    return f"{y}-{m}-{d}"


def extract_url(url: str) -> dict[str, Any]:
    raw = fetch(url)
    doc = html.fromstring(raw)
    prop = enpproperty(raw)

    title = prop.get("title", "")
    if not title:
        for p in doc.xpath('//div[contains(@class,"article")]/p[not(contains(@class,"sec"))]'):
            title = clean_text("".join(p.itertext()))
            if title:
                break
    if not title:
        title = clean_text("".join(doc.xpath("//title/text()")))

    author = re.sub(r"\s+", "", prop.get("author", ""))
    subtitle = prop.get("subtitle", "") or prop.get("introtitle", "")

    date_text = ""
    for value in doc.xpath('//*[contains(@class,"newstime")]/text()'):
        date_text = clean_text(value)
        if date_text:
            break
    article_date = date_from_url(url) or ""
    if not article_date:
        found = re.search(r"(\d{4})年(\d{1,2})月(\d{1,2})日", date_text)
        if found:
            article_date = f"{found.group(1)}-{int(found.group(2)):02d}-{int(found.group(3)):02d}"

    page = ""
    for xpath in (
        '//meta[@name="author"]/@content',
        '//*[@id="articleContent"]/ancestor::div[contains(@class,"article-box")]//*[contains(@class,"date")]/text()',
    ):
        found = doc.xpath(xpath)
        for value in found:
            match = re.search(r"第\s*0?(\d+)\s*版", value)
            if match:
                page = f"{int(match.group(1)):02d}"
                break
        if page:
            break

    paragraphs: list[str] = []
    content = doc.xpath('//*[@id="articleContent"]')
    if not content:
        content = doc.xpath('//*[@id="ozoom"]')
    if content:
        for p in content[0].xpath(".//p"):
            text = clean_text("".join(p.itertext()))
            if text:
                paragraphs.append(text)

    clean_title, column = split_column(title)
    return {
        "date": article_date,
        "title": clean_title,
        "subtitle": subtitle,
        "author": author,
        "page": page,
        "column": column,
        "url": url,
        "paragraphs": paragraphs,
        "char_count": sum(len(p) for p in paragraphs),
        "paragraph_count": len(paragraphs),
    }


def list_candidates(target: date, pages: list[str], allow_fallback: bool = True) -> dict[str, Any]:
    requested = target.isoformat()
    chosen: date | None = None
    raw_rows: list[dict[str, Any]] = []
    page_errors: list[str] = []

    for offset in range(0, 4 if allow_fallback else 1):
        candidate_date = target - timedelta(days=offset)
        rows: list[dict[str, Any]] = []
        errors: list[str] = []
        for page in pages:
            layout_url = (
                f"{PAPER_ROOT}/layout/{candidate_date:%Y%m}/{candidate_date:%d}/node_{page}.html"
            )
            try:
                raw = fetch(layout_url, retries=1)
            except Exception as exc:  # noqa: BLE001
                errors.append(str(exc))
                continue
            doc = html.fromstring(raw)
            page_name = ""
            ban = doc.xpath('//p[contains(@class,"ban")]/text()')
            if ban:
                page_name = clean_text(ban[0])
                page_name = re.sub(r"^第\s*0?\d+\s*版[：:]\s*", "", page_name)
            seen: set[str] = set()
            for link in doc.xpath('//a[contains(@href,"content_")]'):
                href = link.get("href") or ""
                title = clean_text("".join(link.itertext()))
                if not href or not title:
                    continue
                url = urllib.parse.urljoin(layout_url, href)
                if url in seen:
                    continue
                seen.add(url)
                if any(pattern in title for pattern in SKIP_TITLE_PATTERNS):
                    continue
                rows.append(
                    {
                        "date": candidate_date.isoformat(),
                        "page": page,
                        "page_name": page_name,
                        "listed_title": title,
                        "url": url,
                    }
                )
        if rows:
            chosen = candidate_date
            raw_rows = rows
            page_errors = errors
            break

    if not chosen:
        raise RuntimeError(
            "没有取到版面内容："
            + (page_errors[0] if page_errors else f"{requested} 没有可用版面")
        )

    def hydrate(row: dict[str, Any]) -> dict[str, Any] | None:
        try:
            article = extract_url(row["url"])
        except Exception:  # noqa: BLE001
            return None
        if not article["paragraphs"] or not article["title"]:
            return None
        return {
            "date": article["date"] or row["date"],
            "page": article["page"] or row["page"],
            "page_name": row["page_name"],
            "title": article["title"],
            "column": article["column"],
            "author": article["author"],
            "url": article["url"],
            "char_count": article["char_count"],
            "paragraph_count": article["paragraph_count"],
        }

    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
        results = list(pool.map(hydrate, raw_rows))
    candidates = [item for item in results if item]

    # 过滤掉图片说明、短讯、广告软文等不合适的材料。
    reasonable = [item for item in candidates if 450 <= item["char_count"] <= 4000]
    if reasonable:
        candidates = reasonable

    def column_rank(column: str) -> int:
        for idx, name in enumerate(TOP_COLUMNS):
            if name in column:
                return idx
        return len(TOP_COLUMNS)

    def rank(item: dict[str, Any]) -> tuple[int, int, int]:
        try:
            page_index = pages.index(item["page"])
        except ValueError:
            page_index = 99
        top = column_rank(item["column"])
        length_gap = abs(item["char_count"] - 1350)
        return (page_index, top, length_gap)

    candidates.sort(key=rank)

    return {
        "requested_date": requested,
        "date": chosen.isoformat(),
        "is_requested_date": chosen.isoformat() == requested,
        "candidates": candidates,
        "note": (
            f"已回退到最近一期 {chosen.isoformat()}（共 {len(candidates)} 篇候选）。"
            if chosen.isoformat() != requested
            else f"共 {len(candidates)} 篇候选，已按版面与栏目优先级排序。"
        ),
    }


def parse_date(value: str | None) -> date:
    if not value:
        return now_cn().date()
    try:
        return date.fromisoformat(value)
    except ValueError as exc:
        raise SystemExit(f"日期格式应为 YYYY-MM-DD：{value}") from exc


def main() -> None:
    parser = argparse.ArgumentParser(description="人民日报文章抓取与抽取")
    sub = parser.add_subparsers(dest="command", required=True)

    p_list = sub.add_parser("list", help="列出指定日期（或最近一期）的候选文章")
    p_list.add_argument("--date", help="YYYY-MM-DD，默认今天（北京时间）")
    p_list.add_argument("--pages", default=DEFAULT_PAGES, help="版面号码，逗号分隔")
    p_list.add_argument("--no-fallback", action="store_true", help="不自动回退到前一期")

    p_extract = sub.add_parser("extract", help="抽取一篇文章的完整正文")
    p_extract.add_argument("url")

    args = parser.parse_args()
    try:
        if args.command == "list":
            pages = [p.strip().zfill(2) for p in args.pages.split(",") if p.strip()]
            result = list_candidates(
                parse_date(args.date), pages, allow_fallback=not args.no_fallback
            )
        else:
            result = extract_url(args.url)
    except Exception as exc:  # noqa: BLE001
        print(f"错误：{exc}", file=sys.stderr)
        raise SystemExit(1) from exc

    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
