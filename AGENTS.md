# PlaylistMatch development workflow

- Check Git status and switch to a task-specific branch before implementation. Preserve unrelated changes.
- Commit coherent increments locally using the project author's identity and a one-line imperative message.
- Run npm test, npm run check and git diff --check. Verify changed Spotify behavior in the installed client and record outstanding live checks.
- When implementation and verification are complete, tell the user it is time to open a merge request, review the diff and merge. Include the intended base branch and test results.
