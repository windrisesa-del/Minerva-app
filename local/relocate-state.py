"""Relocate Minerva-owned paths in copied state and Pi session headers."""

import argparse
import json
import os
from pathlib import Path
import re


def relocate(path, roots):
    if not os.path.isabs(path):
        return path
    normalized = os.path.normcase(os.path.normpath(path))
    for previous, current in roots:
        prefix = os.path.normcase(os.path.normpath(previous))
        if normalized == prefix or normalized.startswith(prefix + os.sep):
            return os.path.normpath(os.path.join(current, os.path.relpath(path, previous)))
    return path


def replace_file(file, contents):
    temporary = file.with_name(f".{file.name}.relocate")
    temporary.write_bytes(contents)
    temporary.replace(file)


def session_scope(cwd):
    return "--" + re.sub(r"[/\\:]", "-", cwd.lstrip("/\\")) + "--"


def update_projects(agent, roots):
    file = agent / "minerva-projects.json"
    if not file.is_file():
        return
    data = json.loads(file.read_text(encoding="utf-8"))
    changed = False
    for project in data["projects"]:
        before = project["folderPath"]
        after = relocate(before, roots)
        if after != before:
            project["folderPath"] = after
            project["folderKey"] = os.path.normcase(after)
            changed = True
    if changed:
        replace_file(file, json.dumps(data, ensure_ascii=False, indent=2).encode("utf-8"))


def update_shell(agent, roots, bundled_shell):
    file = agent / "settings.json"
    data = json.loads(file.read_text(encoding="utf-8")) if file.is_file() else {}
    before = data.get("shellPath")
    after = relocate(before, roots) if isinstance(before, str) and before else str(bundled_shell)
    if before != after:
        data["shellPath"] = after
        replace_file(file, json.dumps(data, ensure_ascii=False, indent=2).encode("utf-8"))


def update_sessions(agent, roots):
    sessions = agent / "sessions"
    for file in list(sessions.glob("*/*.jsonl")):
        header, newline, entries = file.read_bytes().partition(b"\n")
        if not header:
            continue
        record = json.loads(header)
        if record.get("type") != "session" or not isinstance(record.get("cwd"), str):
            continue
        before = record["cwd"]
        after = relocate(before, roots)
        if before == after:
            continue
        scope = sessions / session_scope(after)
        destination = scope / file.name
        if destination != file and destination.exists():
            raise FileExistsError(f"Conflicting relocated Minerva session: {file.name}")
        record["cwd"] = after
        if destination != file:
            scope.mkdir(exist_ok=True)
            file.rename(destination)
        replace_file(destination, json.dumps(record, ensure_ascii=False).encode("utf-8") + newline + entries)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--legacy-web-parent", type=Path)
    parser.add_argument("--legacy-chats", type=Path)
    arguments = parser.parse_args()
    root = Path(__file__).resolve().parent
    agent = root / "runtime" / "home" / ".pi" / "agent"
    marker = root / "runtime" / "layout-root.txt"
    previous = marker.read_text(encoding="utf-8").strip() if marker.is_file() else ""
    roots = []
    if arguments.legacy_chats:
        roots.append((arguments.legacy_chats, agent / "minerva-chats"))
    if arguments.legacy_web_parent:
        roots.append((arguments.legacy_web_parent, root))
    if previous and os.path.normcase(previous) != os.path.normcase(str(root)):
        roots.append((previous, root))
    if roots:
        update_projects(agent, roots)
        update_sessions(agent, roots)
    update_shell(agent, roots, root / "runtime" / "git" / "bin" / "bash.exe")
    if previous != str(root):
        replace_file(marker, (str(root) + "\n").encode("utf-8"))


if __name__ == "__main__":
    main()
