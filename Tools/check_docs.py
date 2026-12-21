"""Run from the checkout root with python3 Tools/check_docs.py."""
from pathlib import Path
import json
import re
import sys

def check(root):
    errors = []
    def require(ok, message):
        if not ok:
            errors.append(message)
    def read(name):
        return (root / name).read_text(encoding="utf-8")
    docs = ["ABOUT.md", "Docs/API.md", "Docs/Architecture.md", "Docs/SECURITY.md",
            "Docs/WEBSOCKET.md", "Docs/SOLUTIONS_AND_USE_CASES.md"]
    for name in docs:
        body = read(name)
        for match in re.finditer(r'(?i)zero-dependency edge|zero-locking|Entropy\.Evaluate|rollback on loop|0\.88.{0,80}rollback|under 250ms|tamper-proof|stored immutably', body):
            errors.append(f"{name}: review unsupported claim {match[0]}")
        for url in re.findall(r'\]\(([^)]+)\)', body):
            target = url.split('#')[0]
            if target and ':' not in target and not target.startswith('/'):
                require((root / name).parent.joinpath(target).exists(), f"{name}: missing {target}")
        for block in re.findall(r'```json\n(.*?)\n```', body, re.S):
            json.loads(block)
    for name in [docs[2], docs[5]]:
        diagrams = re.findall(r'```mermaid\n(.*?)\n```', read(name), re.S)
        require(bool(diagrams), f"{name}: missing architecture or workflow diagram")
        for graph in diagrams:
            require(graph.startswith("flowchart ") and "-->" in graph, f"{name}: check flowchart")
    require("wss://sarembok.com/ws" in read(docs[4]), "Check the hosted WebSocket path")
    require("GetEntropyMetrics" in read(docs[1]), "Missing hosted metrics method")
    require("Business Source License 1.1" in read("ABOUT.md") and
            read("LICENSE").startswith("Business Source License 1.1"), "Check license summary")
    for name in ["frontend/about.html", "frontend/docs.html"]:
        body = read(name)
        require("enterprise software platform" in body.lower() and "software project" not in body.lower(), name)
    for block in re.findall(r'<script type="application/ld\+json">(.*?)</script>', read("frontend/about.html"), re.S):
        json.loads(block)
    for name in ["frontend/index.html", "frontend/legacy.html", "fabric/ui/index.html"]:
        require(not re.search(r"zero-dependency edge|under 250ms|zero-locking SQLite|0 false alarms on additive keys", read(name), re.I), name)
    for folder in ["frontend", "public"]:
        name = folder + "/generated/visuals/halt_trace_map.svg"
        require("Threshold: H(X) &gt;= 0.88" not in read(name), name)
    for name in ["Tools/Visualizer.js", "public/generated/visuals/live_drift_map.svg",
                 "frontend/generated/visuals/live_drift_map.svg"]:
        body = read(name)
        for phrase in ["SYNC: ZERO LOCKING", "CHECKPOINT [VERIFIED]", "Threshold: H(X) &gt;= 0.88",
                       "executed with zero SQLite-WAL database corruption", "SAFETY LIMIT: 0.88"]:
            require(phrase not in body, f"{name}: unsupported label {phrase}")
    for name in ("frontend/legacy.html", "fabric/ui/index.html"):
        body = read(name)
        require("SIMULATION · EXAMPLE DATA" in body and "HMAC_SHA256_VERIFIED" not in body, name)
        require("EXPORT WAL LEDGER" not in body and "sarembok_wal_ledger_" not in body, name)
    for name in ("frontend", "public"):
        for component in ("UnifiedCockpit", "AudioWaveVisualizer"):
            body = read(f"{name}/components/{component}.html")
            require("SIMULATION · SAMPLE" in body or "DEMO · SAMPLE" in body, component)
    for name in ("SAREMBOK_PRODUCTION_COMPLETION_REPORT", "SAREMBOK_PRODUCTION_QUALIFICATION_REPORT"):
        require(read(f"Docs/{name}.md").startswith("> **Historical evidence."), name)
    require("Replay Live Execution" not in read("frontend/projects.html"), "Label sample replays")
    require("wss://sarembok.com/ws" in read("Docs/UNREAL_INTEGRATION.md"), "Unreal route")
    require("db.backup(dest)" in read("Docs/OPERATIONS.md"), "Review backup example")
    privacy = read("frontend/privacy.html")
    for phrase in ["Immediate Purge", "dedicated, ephemeral headless Chromium container",
                   "destroyed in memory immediately"]:
        require(phrase not in privacy, "Review browser retention wording")
    require("Data Access and Deletion Requests" in privacy, "Missing data request route")
    server = root / "Deployment/cloud/server.py"
    if server.exists():
        source = server.read_text(encoding="utf-8")
        for method in re.findall(r'`([A-Z]\w+)`', read(docs[1])):
            require(f'"{method}"' in source, f"Review hosted method {method}")
        require('current_entropy >= 0.88' in source, "Review hosted alert threshold")
    return errors

if __name__ == "__main__":
    problems = check(Path.cwd())
    if problems:
        sys.exit("\n".join(problems))
    print("Selected documentation consistency checks passed")
