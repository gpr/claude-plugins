#!/usr/bin/env python3
"""Print how an eval trace ended: the lead's last steps, each Agent spawn's background flag,
and the final result line. Usage: trace-tail.py <trace.jsonl>"""
import json
import sys


def short(x, n=240):
    s = x if isinstance(x, str) else json.dumps(x)
    return s.replace("\n", " ")[:n]


lead, spawns, last = [], [], None
for line in open(sys.argv[1]):
    if not line.strip():
        continue
    e = json.loads(line)
    if e.get("type") == "result":
        last = e
    if e.get("type") != "assistant":
        continue
    content = (e.get("message") or {}).get("content")
    for c in content if isinstance(content, list) else []:
        if c.get("type") == "tool_use" and c.get("name") in ("Agent", "Task"):
            i = c.get("input") or {}
            spawns.append(f"{i.get('subagent_type')} background={i.get('run_in_background')}")
        if e.get("parent_tool_use_id"):
            continue
        if c.get("type") == "text":
            lead.append("text: " + short(c.get("text", "")))
        elif c.get("type") == "tool_use":
            lead.append(f"tool {c.get('name')}: " + short(c.get("input")))
print("spawns:", "; ".join(spawns) or "-")
for s in lead[-6:]:
    print("  lead", s)
if last:
    print("result:", short({k: last.get(k) for k in ("subtype", "is_error", "num_turns", "stop_reason")}), short(last.get("result", ""), 400))
