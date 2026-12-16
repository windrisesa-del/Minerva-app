# Working directories and Git worktrees

Minerva no longer shows a directory picker or worktree menu in the sidebar header. Independent chats receive an automatically allocated directory. Projects choose a folder during creation, and new chats within a project use that folder. Existing chats keep their saved working directories. The sidebar file explorer has also been removed; use the system file manager to browse folders. File references and previews remain available in chat.

Backend Git worktree resolution and APIs remain available to identify existing sessions and enforce file access boundaries. Removing the UI does not delete directories, branches, or session files.
