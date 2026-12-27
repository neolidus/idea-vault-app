# Idea Vault app

A small web app for a private, Markdown idea vault on GitHub. It lists ideas, adds new ones and changes their status. It has no server and no database: it reads and saves the vault repository directly.

- The GitHub key is entered on the device and stored only there. Never put it, or any vault notes, in this folder.
- The key, the offline notes and any draft are encrypted on the device behind a passcode (`lock.js`). The app locks when it restarts and after five minutes away. The lock does not protect ideas while the app is open, or against someone who can publish to this app's address.
- Only fine-grained keys are accepted. Give the key this one repository, Contents "Read and write", and an expiry date.
- Every site under one `github.io` address shares storage. Don't publish another app under the account that serves this one.
- Categories come from the table in the vault's `CLAUDE.md`.
- Each save is one commit: the note, its hub and `index.md` together.
- Statuses: `new`, `in-progress` (Working on it), `done` (Completed), `dropped` (Abandoned).

## Check it locally

    node --test test/*.test.mjs
    node test/server.mjs /path/to/a/vault/copy

The second command serves the app at http://localhost:4173 with a pretend GitHub. Connect with `test/vault` and the key `test-key`. It works on a temporary copy.

## Before publishing

    node scripts/publish-check.mjs [folder to publish]

It refuses keys, email addresses, Mac folder names, unlisted files, unknown websites, looser safety rules and commits that would show a real email address. Bump the cache name in `sw.js` when the list of files changes.
