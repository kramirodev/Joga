"""Resumo do mapa gerado pelo Graphify (sem LLM).

Uso: python scripts/knowledge/map_status.py [graphify-out/graph.json]
Sem argumento, usa graphify-out/graph.json relativo à raiz do repositório.
"""
import json
import os
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[2]
path = Path(sys.argv[1]) if len(sys.argv) > 1 else root / "graphify-out" / "graph.json"
if not path.exists():
    print(f"mapa não encontrado: {path}", file=sys.stderr)
    raise SystemExit(2)
with path.open(encoding="utf-8") as fh:
    graph = json.load(fh)
nodes = graph.get("nodes", [])
edges = graph.get("links") or graph.get("edges") or []
communities = {n.get("community") for n in nodes if n.get("community") is not None}
size_kb = path.stat().st_size // 1024
print(
    f"map: {len(nodes)} nodes / {len(edges)} edges / "
    f"{len(communities)} communities / graph.json {size_kb} KB"
)
