# signoff-assets

Screenshots for design sign-off readouts on UI-change pull requests. They live here because GitHub's API can't attach an image to a comment. This branch is never merged.

Layout: `pr-<N>/<sha7>/<n>-<screen>-<theme>.png`, one folder per pull request and signed-off commit. The readout comment on the pull request embeds them.

The rule: dev-env global `claude/CLAUDE.md` → Git Workflow → design sign-off; the procedure is in the `/signoff` skill (https://github.com/brownm09/dev-env/issues/1525).
