#!/usr/bin/env python3
"""Build a small, tiered "context pack" you can give to a chat assistant (the full folder is ~1 GB because of
node_modules, virtualenvs and build output; the real project is ~2 MB and ~600K tokens, too much for one chat).

Output (in ./context-pack, git-ignored):
  00-PROJECT-BRIEF.md   hand-written overview + interview Q&A (copied from docs/INTERVIEW-BRIEF.md)
  01-CODE-MAP.md        every important source file with a one-line purpose (generated)
  02-KEY-CODE.md        the most design-relevant files in full (generated)
  03-INTERVIEW-GUIDE.md the complete end-to-end technical walkthrough (copied from docs/INTERVIEW-GUIDE.md)
  fap-source-slim.zip   all source minus images, lockfiles, hash lists and secrets

Usage: python3 scripts/make_context_pack.py
"""
import ast
import re
import subprocess
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "context-pack"

KEY_FILES = [
    # AI service
    "ai-service/app/agents/supervisor.py", "ai-service/app/agents/fraud_agent.py",
    "ai-service/app/agents/compliance_agent.py", "ai-service/app/agents/audit_agent.py",
    "ai-service/app/agents/common.py", "ai-service/app/analysis.py", "ai-service/app/llm.py",
    "ai-service/app/llm_safety.py", "ai-service/app/mcp_client.py", "ai-service/app/kafka_consumer.py",
    # MCP server
    "mcp-server/app/server.py", "mcp-server/app/tools/sql_tool.py",
    # Java services
    "services/invoice-service/src/main/java/com/financeai/invoice/application/InvoiceService.java",
    "services/invoice-service/src/main/java/com/financeai/invoice/infrastructure/messaging/InvoiceEventPublisher.java",
    "services/invoice-service/src/main/java/com/financeai/invoice/infrastructure/messaging/InvoiceEventConsumer.java",
    "services/invoice-service/src/main/java/com/financeai/invoice/infrastructure/messaging/KafkaErrorHandlingConfig.java",
    "services/invoice-service/src/main/java/com/financeai/invoice/infrastructure/security/GatewayAuthFilter.java",
    "services/payment-service/src/main/java/com/financeai/payment/application/PaymentService.java",
    "services/payment-service/src/main/java/com/financeai/payment/infrastructure/messaging/InvoiceEventListener.java",
    "services/audit-service/src/main/resources/db/migration/V1__create_audit_schema.sql",
    "services/api-gateway/src/main/java/com/financeai/gateway/filter/JwtValidationFilter.java",
    "services/auth-service/src/main/java/com/financeai/auth/application/AuthService.java",
    "services/auth-service/src/main/java/com/financeai/auth/infrastructure/security/RefreshTokenStore.java",
    # Infra and end-to-end spec
    "infra/postgres/roles.sql", "infra/docker-compose.yml", "scripts/smoke_e2e.py",
]

CODE_EXT = {".java", ".py", ".ts", ".tsx", ".sql", ".yml", ".yaml", ".sh", ".mjs"}
SKIP_PARTS = ("/tests/", "/src/test/", ".test.", "/test/", "/samples/", "/docs/screenshots/")
ZIP_SKIP_EXT = {".png", ".jpg", ".jpeg", ".gif", ".ico", ".woff", ".woff2", ".pdf", ".zip", ".jar"}
ZIP_SKIP_NAMES = {"package-lock.json", "requirements.txt", "requirements-dev.txt", "HLD.html", "INTERVIEW-GUIDE.html", ".env"}
LANG = {".java": "java", ".py": "python", ".ts": "ts", ".tsx": "tsx", ".sql": "sql", ".yml": "yaml", ".yaml": "yaml", ".sh": "bash"}


def source_files() -> list[str]:
    out = subprocess.run(["git", "ls-files", "-co", "--exclude-standard"], cwd=ROOT, capture_output=True, text=True, check=True)
    return sorted(f for f in out.stdout.splitlines() if (ROOT / f).is_file())


def describe(path: str) -> str:
    """First sentence of the module docstring / leading comment, or ''."""
    p = ROOT / path
    try:
        text = p.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""
    suffix = p.suffix
    line = ""
    if suffix == ".py":
        try:
            doc = ast.get_docstring(ast.parse(text)) or ""
        except SyntaxError:
            doc = ""
        line = doc.strip().splitlines()[0] if doc.strip() else ""
    elif suffix in {".java", ".ts", ".tsx", ".mjs"}:
        # the doc comment directly above the main declaration, else the first // comment
        m = re.search(r"/\*\*(.*?)\*/\s*(?:@\w+(?:\([^)]*\))?\s*)*(?:public\s+|export\s+|default\s+)?"
                      r"(?:final\s+|abstract\s+)?(?:class|interface|record|enum|function|const)\b", text, re.S)
        if m:
            line = " ".join(re.sub(r"^\s*\*\s?", "", l).strip() for l in m.group(1).splitlines()).strip()
        if not line:
            m = re.search(r"^//\s*(.+)$", text, re.M)
            line = m.group(1) if m else ""
    elif suffix == ".sql":
        m = re.search(r"^--\s*(.+)$", text, re.M)
        line = m.group(1) if m else ""
    elif suffix in {".yml", ".yaml", ".sh"}:
        m = re.search(r"^#(?!!)\s*(.+)$", text, re.M)
        line = m.group(1) if m else ""
    line = re.sub(r"\s+", " ", line).strip()
    return (line[:140] + "…") if len(line) > 140 else line


def build_map(files: list[str]) -> str:
    rows = ["# Code map", "", "One line per important source file (tests, assets and generated files omitted).", ""]
    current = ""
    for f in files:
        p = Path(f)
        if p.suffix not in CODE_EXT or any(s in "/" + f for s in SKIP_PARTS) or p.name.endswith(".d.ts"):
            continue
        if p.name in {"__init__.py", "vite-env.d.ts"}:
            continue
        top = "/".join(p.parts[:2]) if p.parts[0] in {"services", "ai-service", "mcp-server", "frontend"} else p.parts[0]
        if top != current:
            rows += ["", f"## {top}"]
            current = top
        rel = "/".join(p.parts[len("/".join(top.split("/")).split("/")):]) or p.name
        desc = describe(f)
        rows.append(f"- `{rel}`" + (f": {desc}" if desc else ""))
    return "\n".join(rows) + "\n"


def build_key_code() -> str:
    parts = ["# Key source files (full text)", "",
             "The files that best explain the design. Other services are copies of the same patterns "
             "(GatewayAuthFilter, KafkaErrorHandlingConfig and the paging/exception helpers repeat in every Java service).", ""]
    for rel in KEY_FILES:
        p = ROOT / rel
        if not p.exists():
            raise SystemExit(f"missing key file: {rel}")
        lang = LANG.get(p.suffix, "")
        parts += [f"## {rel}", "", f"```{lang}", p.read_text(encoding="utf-8", errors="replace").rstrip(), "```", ""]
    return "\n".join(parts)


def build_zip(files: list[str], target: Path) -> int:
    n = 0
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for f in files:
            p = Path(f)
            if p.suffix.lower() in ZIP_SKIP_EXT or p.name in ZIP_SKIP_NAMES or f.startswith("context-pack/"):
                continue
            z.write(ROOT / f, f"finance-ai-platform/{f}")
            n += 1
    return n


def main() -> None:
    OUT.mkdir(exist_ok=True)
    files = source_files()
    (OUT / "00-PROJECT-BRIEF.md").write_text((ROOT / "docs/INTERVIEW-BRIEF.md").read_text(encoding="utf-8"), encoding="utf-8")
    (OUT / "01-CODE-MAP.md").write_text(build_map(files), encoding="utf-8")
    (OUT / "02-KEY-CODE.md").write_text(build_key_code(), encoding="utf-8")
    (OUT / "03-INTERVIEW-GUIDE.md").write_text((ROOT / "docs/INTERVIEW-GUIDE.md").read_text(encoding="utf-8"), encoding="utf-8")
    count = build_zip(files, OUT / "fap-source-slim.zip")

    print(f"context pack written to {OUT}")
    for name in ("00-PROJECT-BRIEF.md", "01-CODE-MAP.md", "02-KEY-CODE.md", "03-INTERVIEW-GUIDE.md", "fap-source-slim.zip"):
        size = (OUT / name).stat().st_size
        tokens = f"  (~{size // 4000}K tokens)" if name.endswith(".md") else f"  ({count} files)"
        print(f"  {name:24} {size / 1024:8.0f} KB{tokens}")


if __name__ == "__main__":
    main()
