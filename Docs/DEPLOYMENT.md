# Deploying public frontend changes

The public checkout provides the website and developer tools. The hosted backend has a separate Enterprise release process. The reference edge reads a frontend directory mounted at `/srv`.

1. Identify the active edge mount and compare each proposed change with its current file. Preserve existing release-specific edits, including the qualification dashboard.
2. Review the source revision and save the original files outside the web root. Test the update in a disposable copy and confirm rollback restores the original bytes.
3. Publish only reviewed files. Verify the mounted copies and public pages separately. Check `/docs`, `/about`, `/projects` and `/?chat=1`. Run `/qualification` in Frontier and check that the dashboard still renders.
4. If verification fails, restore the saved versions only after confirming there are no intervening changes.

A repository merge alone does not change the running service. See [operations](OPERATIONS.md) for database recovery and [architecture](Architecture.md) for internal service roles.
