# MidNote Claude connector (MCP server)

A small Cloudflare Worker that lets **Claude read your MidNote notes, add new ones, change them, and move them to the Trash** (what a key may do depends on its scopes). It is a remote MCP server: Claude connects to it
from Anthropic's cloud, authenticates with a **MidManStudio key** (`mids_...`, made in the mms-accounts portal), and the Worker talks to
Supabase through a handful of locked-down SQL functions (`midnote-014-mcp.sql`, then `midnote-015-mcp-write.sql`; SQL is run by hand in Supabase and is not kept in this repo). It stores nothing and logs nothing.

## What Claude can do

| Tool | Needs scope | What it does |
|---|---|---|
| `overview` | read | counts, the folders (with ids), the tags in use |
| `list_entries` | read | find / list notes, todos, boards, folders (search words, type, tag, folder, changed-since, paging) |
| `get_entry` | read | one entry in full: text (all pages), todo steps and done state, board nodes (with ids) and connections, comments. Its `Updated` value is the `expected_version` the change tools want |
| `create_note` | create | a NEW note (plain text / light Markdown), optional folder and existing tags; tagged `AI Generated`. Follows the person's rules (below) |
| `create_todo` | create | a NEW todo with steps, same options |
| `create_board` | create | a NEW board: nodes and arrows by key; the app's own layout places them |
| `create_folder` | create | a NEW folder (top level or inside another). Refused at the plan's folder limit (free 5, gold 25, platinum none; the Examples folder is not counted) and past 5 levels. Only tags already in use; no `AI Generated` tag (a folder's tags apply to everything inside it) |
| `update_note` | update | override a note with new text; the version in its name goes up by one |
| `update_todo` | update | change title / tags / folder, or replace the steps (a step with the same title keeps its id and state) |
| `update_board` | update | add nodes and links (placed below what is there), edit or remove nodes by id; existing nodes keep their positions |
| `update_folder` | update | rename a folder, move it (inside another folder or to `root`; never into itself or something inside it, 5 levels at most) or change its tags |
| `delete_entry` | delete | move a note / todo / board / folder to the **Trash**. Never a hard delete. For a folder, `contents` is `lift` (default: what is directly inside moves up one level) or `all` (everything inside goes too); a folder with locked entries, or more than 199 things inside, is refused |
| `restore_entry` | delete | take one out of the Trash. A folder comes back alone (what went with it stays in the Trash) and the plan's folder limit applies again |

## The person's rules

The person keeps rules for Claude in a note called **Claude connector rules** (the server instructions tell Claude to read it before it
creates, changes or deletes anything). Two of them are enforced by the connector itself, so they hold even if Claude forgets:

1. **No duplicate notes.** `create_note` looks for a live note with the same name (ignoring a trailing ` vN`, capitals and spacing) and
   refuses, pointing at the existing note: new information goes into it with `update_note`.
2. **A version number in the name.** `create_note` makes `Plan` into `Plan v1`. `update_note` with new text bumps `Plan v2` to `Plan v3`
   (a name with no version counts as v1). A rename on its own keeps the version, so an older version can be marked for deletion by putting
   the marker at the front: `DELETE Plan v1`. A rename or a move also leaves the tags alone; `AI Generated` is only added when Claude
   writes the text (or the tags are set).

These apply to **notes** only, as the rules are written. Any further rule the person adds to that note is followed by Claude reading it; a rule
that must be enforced in code goes in `tools.ts`.

## How a change stays safe

* **Compare and set.** Every change names the `Updated` value Claude read (`expected_version`). The database locks the entry and makes the
  change only if the entry is still at that value (to the second). If it moved, nothing is changed and Claude is told to read it again.
* **What it cannot see: a phone edit that has not synced.** The cloud keeps the newest whole entry, so a change from here replaces what the
  cloud holds; an edit still waiting on the phone is older and would lose when the phone next syncs. Claude is told to ask the person to
  sync first when in doubt. (A phone-side "keep both" for that case would be a change to the sync engine, not to this Worker.)
* **Only whitelisted fields** can be set (title, tags, folder, a note's text, a todo's steps, a board's nodes/edges). Everything else the entry
  holds (themes, icon, comments, reminders...) is carried over untouched. A folder must exist; locked, encrypted, folder and trashed entries
  are refused.
* **Trash, not delete.** `delete_entry` sets `deletedAt` exactly like the app's own Trash; the row stays and the app can restore it.
* A change is **timestamped after what is stored** (so it is never lost to a clock that runs ahead) and logged: **60 changes per key per hour**.

What Claude still cannot do:

* **Locked notes** show a title and nothing else (their content is encrypted on the phone; the ciphertext never leaves the database).
  They cannot be changed or deleted here. Trashed entries are left out of lists.
* **Folders** can be made, renamed, moved and trashed here, within the plan's limits (below). Moving a note, todo or board into or out of a folder is `folder_id` on its own update tool.
* A note with **several pages** cannot have its text replaced from here (only page 1 would change); edit it on the phone.
* It sees the **cloud copy only**: what the phone has synced. Tap Sync now (or turn on automatic sync) for Claude to see recent edits.
  What Claude creates or changes reaches the phone on its next sync.
* Creating follows your plan's cloud limits exactly like the phone's own sync, plus **40 creates per key per hour**.
* **Plan limits for folders and tags** (the same numbers as `src/lib/utils/plan.ts`; they live in one place in the SQL, `midnote_mcp_plan_caps`): free 5 folders and 20 tags, gold 25 and 100, platinum and owner none. A folder is refused at the limit (also when one is restored from the Trash). A NEW tag name on a note, todo or board is made only while the plan has room (the database counts the different tags on live notes, todos and boards; built-in tags are not counted) and otherwise left off, with the reason in the answer. A folder never makes a tag: it only takes tags already in use. The phone's own tag list can hold tags that are on nothing yet, which the database cannot see, so the connector can be a little more generous than the phone; nothing on the phone is ever removed because of it.

## Setup, once

1. **Supabase**: run `midnote-014-mcp.sql`, then `midnote-015-mcp-write.sql`, then `midnote-017-mcp-folders.sql` in the SQL editor (after 013). All are safe to run again. Run 015 **before** deploying a Worker that has the change tools (`create_note` asks it for the duplicate check) and 017 **before** deploying a Worker that has the folder tools and new tags (it adds new functions only; the existing ones are not touched).
2. **Make a key**: in the mms-accounts portal create a new secret, labelled e.g. `Claude connector`. Copy it when it is shown (once).
3. **Tag the key** (until the portal has a service picker): in the SQL editor
   ```sql
   select id, label, secret_prefix, service_slug, scopes from public.mid_secrets order by created_at desc limit 10;
   update public.mid_secrets set service_slug = 'midnote', scopes = '{read,create,update,delete}' where id = 'PASTE-THE-ID';  -- '{read}' = read-only key, '{read,create}' = can add but not change
   ```
   A key with no `service_slug`, or for another service, is refused by MidNote.
4. **Deploy**: add `deploy-mcp-worker.yml` to `.github/workflows/` and run it (Actions -> Deploy MCP Worker -> Run workflow). It uses the
   secrets the AI Worker already has. It runs the tests first, and ends by printing the connector URL (`https://midnote-mcp.<you>.workers.dev/mcp`).
5. **Claude**: Customize -> Connectors -> Add custom connector. URL = the one above. Sign-in = **No sign-in**. Under **Request headers**
   add `x-api-key` = your `mids_...` key (or `authorization` = `Bearer mids_...`). Claude sends the value exactly as typed.

Try: "What's in my MidNote?", "Find my notes about dragons", "Make a todo for tomorrow's release in MidNote", "Update my Plan note with this".

## If it does not work

* **No "Request headers" section** in Claude's Add custom connector dialog: Anthropic documents request-header authentication as a beta
  that is limited to some organizations. Without it this key route cannot be used, and the connector needs real OAuth sign-in instead
  (a separate round: Supabase Auth as the OAuth server, so you sign in with your MidNote account).
* **401** from Claude: the key is wrong, revoked, expired, not tagged `midnote`, or has no scope. Check step 3.
* **503**: the deploy workflow says which: missing GitHub secret, or SQL 014 / 015 / 017 not run yet.
* Kill switch: set the plain variable `MCP_ENABLED = off` on the Worker (Cloudflare -> midnote-mcp -> Settings -> Variables): every call then answers 503.
* Revoke a key: switch it off in the portal, or `update public.mid_secrets set service_slug = null where id = '...'`. It stops at once.

## Security notes

* The key is hashed (SHA-256) in the Worker and only the **hash** goes to Supabase, where it is matched against `mid_secrets.secret_hash`. The Worker
  is the only thing allowed to call the `midnote_mcp_*` functions (service role); every one of them re-checks the key, so a bug in the Worker
  cannot reach another account's rows.
* A key is a **shared credential**: anyone holding it has its access. Make a separate key just for Claude, give it only the scopes it needs, and
  revoke it if it leaks. (mms-accounts keys are account-wide, not MidNote-only, which is why MidNote insists on the `service_slug` tag.)
* Requests with a browser `Origin` other than claude.ai / claude.com are refused. No sessions, no streams, nothing stored between calls.

## Development

* `node scripts/test-mcp-worker.mjs`: 84 tests, no network, no database (Supabase faked). It also checks that the text Claude writes becomes
  the **same HTML** as the app's own `aiTextToHtml`.
* The entries the Worker creates and changes are typed with the app's own `Note` / `Todo` / `Board` types (`src/entry.ts` imports
  `src/lib/types/entry.ts`) and a board is laid out with the app's own `src/lib/utils/aiBoardLayout.ts`, so a change to those stops the Worker compiling instead of writing rows the phone would reject:
  `npx tsc -p workers/midnote-mcp/tsconfig.json`
* When the SQL changes, test it against a real Postgres (the ledger/auth tables and `midnote_push_entries` are stubbed locally) as the connector
  rounds did: keys (wrong / expired / revoked / other service / no scope), search and paging, locked and trashed entries, other-account
  isolation, creates (plan limit, duplicates, hourly cap), changes (stale version, whitelist, folder checks, Trash and back, hourly cap,
  refusals from the push step) and function permissions. Then run the Worker's own code against it, and check every row it wrote with the
  app's `decodeRow` + `normalizeEntry`.
* Protocol: serves both MCP eras on one endpoint, statelessly: the modern one (2026-07-28: no handshake, version in every request's `_meta`,
  `server/discover`) and the legacy one (`initialize`, 2025-11-25 and earlier). Only tools are offered.
