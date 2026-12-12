#!/usr/bin/env python3
"""Build docs/INTERVIEW-GUIDE.html from docs/INTERVIEW-GUIDE.md (single source of truth).

The page reuses the HLD page's design (tokens, light/dark theme, contents rail) and its architecture diagram.
A small Markdown converter handles exactly what the guide uses: headings, paragraphs, bullet/numbered lists,
pipe tables, code fences, inline code/bold/italic, and the `<!-- arch-svg -->` marker.

Usage: python3 scripts/build_guide_page.py [--fragment-out PATH]
  --fragment-out  also write a fragment (no <html>/<head>/<body>) for publishing as a claude.ai artifact
"""
import html
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "docs/INTERVIEW-GUIDE.md"
HLD = ROOT / "docs/HLD.html"
OUT = ROOT / "docs/INTERVIEW-GUIDE.html"
TITLE = "Finance AI Platform Interview Guide"
EXTRA_CSS = """
/* guide-specific: long inline code must wrap on narrow screens; scroll areas show a focus ring */
p code, li code, td code { white-space: normal; overflow-wrap: anywhere; }
.diagram svg { width: 100%; min-width: 680px; max-width: 962px; }
.table-wrap:focus-visible, pre:focus-visible, .diagram:focus-visible { outline: 2px solid hsl(var(--ring)); outline-offset: 2px; }
"""


def inline(text: str) -> str:
    parts = text.split("`")
    out = []
    for i, part in enumerate(parts):
        esc = html.escape(part, quote=False)
        if i % 2:
            out.append(f"<code>{esc}</code>")
        else:
            esc = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", esc)
            esc = re.sub(r"(?<![\*\w])\*(?!\s)(.+?)(?<!\s)\*(?![\*\w])", r"<em>\1</em>", esc)
            out.append(esc)
    return "".join(out)


def slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")


def architecture_svg() -> str:
    s = HLD.read_text(encoding="utf-8")
    a = s.index('<svg viewBox="0 0 962 640"')
    b = s.index("</svg>", a) + len("</svg>")
    return ('<figure><div class="diagram" tabindex="0" role="region" aria-label="Architecture diagram">' + s[a:b] + "</div><figcaption>Amber lines are Kafka traffic, violet is the AI plane. "
            "Java services run as local processes; everything else runs in Docker.</figcaption></figure>")


def convert(md: str) -> tuple[str, str, list[tuple[str, str]], str]:
    lines = md.splitlines()
    body: list[str] = []
    toc: list[tuple[str, str]] = []
    title, lede = TITLE, ""
    i, section_open, skip_next_fence = 0, False, False
    last_heading = "Table"

    def close_section():
        nonlocal section_open
        if section_open:
            body.append("</section>")
            section_open = False

    while i < len(lines):
        line = lines[i]
        if not line.strip():
            i += 1
            continue
        if line.strip() == "<!-- arch-svg -->":
            body.append(architecture_svg())
            skip_next_fence = True
            i += 1
            continue
        if line.startswith("```"):
            j = i + 1
            code = []
            while j < len(lines) and not lines[j].startswith("```"):
                code.append(lines[j])
                j += 1
            if skip_next_fence:
                skip_next_fence = False
            else:
                body.append('<pre tabindex="0" role="region" aria-label="Diagram or code">' + html.escape("\n".join(code), quote=False) + "</pre>")
            i = j + 1
            continue
        if line.startswith("# "):
            title = line[2:].strip()
            i += 1
            continue
        if line.startswith("## "):
            close_section()
            heading = line[3:].strip()
            m = re.match(r"(\d+)\.\s+(.*)", heading)
            num, name = (m.group(1), m.group(2)) if m else ("", heading)
            sid = f"s{num}" if num else slug(name)
            toc.append((sid, name))
            last_heading = name
            label = f'<span class="sn">{int(num):02d}</span>' if num else ""
            body.append(f'<section id="{sid}"><h2>{label}{inline(name)}</h2>')
            section_open = True
            i += 1
            continue
        if line.startswith("### "):
            last_heading = line[4:].strip()
            body.append(f"<h3>{inline(line[4:].strip())}</h3>")
            i += 1
            continue
        if line.startswith("#### "):
            body.append(f"<h4>{inline(line[5:].strip())}</h4>")
            i += 1
            continue
        if line.startswith("|"):
            rows = []
            while i < len(lines) and lines[i].startswith("|"):
                rows.append([c.strip() for c in lines[i].strip().strip("|").split("|")])
                i += 1
            head, data = rows[0], [r for r in rows[2:]]
            label = html.escape(last_heading, quote=True)
            t = (f'<div class="table-wrap" tabindex="0" role="region" aria-label="Table: {label}"><table><thead><tr>'
                 + "".join(f"<th>{inline(c)}</th>" for c in head) + "</tr></thead><tbody>")
            for r in data:
                t += "<tr>" + "".join(f"<td>{inline(c)}</td>" for c in r) + "</tr>"
            body.append(t + "</tbody></table></div>")
            continue
        bullet = re.match(r"^- (.*)", line)
        numbered = re.match(r"^\d+\.\s+(.*)", line)
        if bullet or numbered:
            ordered = bool(numbered)
            items = []
            while i < len(lines):
                m = re.match(r"^- (.*)", lines[i]) if not ordered else re.match(r"^\d+\.\s+(.*)", lines[i])
                if not m:
                    break
                text = m.group(1)
                i += 1
                while i < len(lines) and lines[i].startswith("  ") and lines[i].strip():
                    text += " " + lines[i].strip()
                    i += 1
                items.append(text)
            tag = 'ol class="plain"' if ordered else "ul"
            body.append(f"<{tag}>" + "".join(f"<li>{inline(t)}</li>" for t in items) + f"</{tag.split()[0]}>")
            continue
        para = []
        while i < len(lines) and lines[i].strip() and not re.match(r"^(#|\||```|- |\d+\.\s)", lines[i]):
            para.append(lines[i].strip())
            i += 1
        text = " ".join(para)
        if not section_open and not lede:
            lede = inline(text)
        else:
            body.append(f"<p>{inline(text)}</p>")
    close_section()
    return title, lede, toc, "\n".join(body)


def page(title: str, lede: str, toc, body: str) -> str:
    hld = HLD.read_text(encoding="utf-8")
    head = hld[hld.index("<title>"): hld.index("</style>") + len("</style>")]
    head = re.sub(r"<title>.*?</title>", f"<title>{TITLE}</title>", head, count=1)
    head = head[: -len("</style>")] + EXTRA_CSS + "</style>"
    rail = "\n".join(f'      <li><a href="#{sid}">{html.escape(name)}</a></li>' for sid, name in toc)
    script = """<script>
(function () {
  var links = Array.prototype.slice.call(document.querySelectorAll("#toc a"));
  var map = {}; links.forEach(function (a) { map[a.getAttribute("href").slice(1)] = a; });
  var secs = links.map(function (a) { return document.getElementById(a.getAttribute("href").slice(1)); }).filter(Boolean);
  function setActive(id) { links.forEach(function (a) { a.classList.toggle("active", a === map[id]); }); }
  if ("IntersectionObserver" in window) {
    var io = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) setActive(e.target.id); }); }, { rootMargin: "-15% 0px -75% 0px" });
    secs.forEach(function (s) { io.observe(s); });
  }
  setActive(secs.length ? secs[0].id : "");
})();
</script>"""
    return f"""{head}

<div class="shell">
  <nav class="rail" aria-label="Contents">
    <div class="brand">Finance AI Platform</div>
    <div class="sub">Interview guide</div>
    <ol id="toc">
{rail}
    </ol>
  </nav>
  <main>
    <header class="hero">
      <div class="eyebrow">Interview guide · end-to-end technical reference</div>
      <h1>Finance AI Platform, end to end</h1>
      <p class="lede">{lede}</p>
      <div class="meta">
        <span class="pill"><b>7</b> Java services</span>
        <span class="pill"><b>6</b> AI agents</span>
        <span class="pill"><b>6</b> MCP tools</span>
        <span class="pill"><b>8</b> Kafka topics</span>
        <span class="pill ok"><b>745</b> unit tests · <b>25-step</b> end-to-end test</span>
      </div>
    </header>
{body}
    <footer class="end">Finance AI Platform · Interview guide · generated from docs/INTERVIEW-GUIDE.md</footer>
  </main>
</div>
{script}
"""


def main() -> None:
    title, lede, toc, body = convert(SRC.read_text(encoding="utf-8"))
    fragment = page(title, lede, toc, body)
    wrapper = ('<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n'
               '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n')
    i = fragment.index("</style>") + len("</style>")
    OUT.write_text(wrapper + fragment[:i] + "\n</head>\n<body>" + fragment[i:] + "\n</body>\n</html>\n", encoding="utf-8")
    print(f"wrote {OUT.relative_to(ROOT)} ({OUT.stat().st_size / 1024:.0f} KB, {len(toc)} sections)")
    if "--fragment-out" in sys.argv:
        target = Path(sys.argv[sys.argv.index("--fragment-out") + 1])
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(fragment, encoding="utf-8")
        print(f"wrote fragment {target}")


if __name__ == "__main__":
    main()
