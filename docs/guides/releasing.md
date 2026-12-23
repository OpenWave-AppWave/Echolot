# Releasing

For the team that maintains this repository.

1. Merge pull requests as usual. Titles in Conventional Commits decide the next version: `fix` raises the patch, `feat`
   the minor, `!` marks a breaking change (before 1.0.0 it raises the minor).
2. After each merge the `release` workflow opens or updates one pull request named `chore(main): release X.Y.Z` with the
   changelog and the version. It also starts the required checks on it: GitHub does not start them by itself for a
   pull request opened by a workflow.
3. Read the changelog in that pull request. Fix a wrong line by editing the merged pull request's description, as the
   [release-please documentation](https://github.com/googleapis/release-please#how-can-i-fix-release-notes) shows.
4. Merge it when the checks are green. The workflow tags `vX.Y.Z` and publishes the GitHub release.
5. When the repository variable `DEPLOY_ENABLED` is `true`, the release is deployed to production through Coolify.
   Merging any other pull request deploys nothing.

For the first stable version, add `"release-as": "1.0.0"` to `release-please-config.json` in its own pull request and
remove it after that release.

The deploy job stops when `main` moved past the tag in the meantime: merge the next release pull request to deploy.

To go back, revert the change in a new pull request and release it. Database migrations only go forward: read the release
notes for a migration first. Restoring a backup is the way back across one.
