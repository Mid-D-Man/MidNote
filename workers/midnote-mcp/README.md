# MidNote Claude connector (MCP server)

A small Cloudflare Worker that lets **Claude read your MidNote notes and add new ones**. It is a remote MCP server: Claude connects to it
from Anthropic's cloud, authenticates with a **MidManStudio key** (`mids_...`, made in the mms-accounts portal), and the Worker talks to
Supabase through a handful of locked-down SQL functions (`supabase/midnote-014-mcp.sql`). It stores nothing and logs nothing.

## What Claude can do

| Tool | Needs scope | What it does |
|---|---|---|
| `overview` | read | counts, the folders (with ids), the tags in use |
| `list_entries` | read | find / list notes, todos, boards, folders (search words, type, tag, folder, changed-since, paging) |
| `get_entry` | read | one entry in full: text (all pages), todo steps and done state, board nodes and connections, comments |
| `create_note` | create | a NEW note (plain text / light Markdown), optional folder and existing tags; tagged `AI Generated` |
| `create_todo` | create | a NEW todo with steps, same options |

What it deliberately does **not** do:

* **No editing, no deleting.** The cloud keeps the newest whole entry, so a write from here to an existing note could silently replace an
  edit still waiting on your phone. Creating a new entry cannot collide with anything.
* **Locked notes** show a title and nothing else (their content is encrypted on the phone; the ciphertext never leaves the database).
  Trashed entries are left out.
* It sees the **cloud copy only**: what the phone has synced. Tap Sync now (or turn on automatic sync) for Claude to see recent edits.
  What Claude creates reaches the phone on its next sync.
* Creating follows your plan's cloud limits exactly like the phone's own sync, plus **40 creates per key per hour**.

## Setup, once

1. **Supabase**: run `supabase/midnote-014-mcp.sql` in the SQL editor (after 013). Safe to run again.
2. **Make a key**: in the mms-accounts portal create a new secret, labelled e.g. `Claude connector`. Copy it when it is shown (once).
3. **Tag the key** (until the portal has a service picker): in the SQL editor
   ```sql
   select id, label, secret_prefix, service_slug, scopes from public.mid_secrets order by created_at desc limit 10;
   update public.mid_secrets set service_slug = 'midnote', scopes = '{read,create}' where id = 'PASTE-THE-ID';  -- '{read}' = read-only key
   ```
   A key with no `service_slug`, or for another service, is refused by MidNote.
4. **Deploy**: add `deploy-mcp-worker.yml` to `.github/workflows/` and run it (Actions -> Deploy MCP Worker -> Run workflow). It uses the
   secrets the AI Worker already has. It runs the tests first, and ends by printing the connector URL (`https://midnote-mcp.<you>.workers.dev/mcp`).
5. **Claude**: Customize -> Connectors -> Add custom connector. URL = the one above. Sign-in = **No sign-in**. Under **Request headers**
   add `x-api-key` = your `mids_...` key (or `authorization` = `Bearer mids_...`). Claude sends the value exactly as typed.

Try: "What's in my MidNote?", "Find my notes about dragons", "Make a todo for tomorrow's release in MidNote".

## If it does not work

* **No "Request headers" section** in Claude's Add custom connector dialog: Anthropic documents request-header authentication as a beta
  that is limited to some organizations. Without it this key route cannot be used, and the connector needs real OAuth sign-in instead
  (a separate round: Supabase Auth as the OAuth server, so you sign in with your MidNote account).
* **401** from Claude: the key is wrong, revoked, expired, not tagged `midnote`, or has no scope. Check step 3.
* **503**: the deploy workflow says which: missing GitHub secret, or SQL 014 not run yet.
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

* `node scripts/test-mcp-worker.mjs`: 39 tests, no network, no database (Supabase faked). It also checks that the text Claude writes becomes
  the **same HTML** as the app's own `aiTextToHtml`.
* The entries the Worker creates are typed with the app's own `Note` / `Todo` types (`src/entry.ts` imports `src/lib/types/entry.ts`),
  so a change to those types stops the Worker compiling instead of writing rows the phone would reject:
  `npx tsc -p workers/midnote-mcp/tsconfig.json`
* When `midnote-014-mcp.sql` changes, test it against a real Postgres (the ledger/auth tables are stubbed locally) as the connector round did:
  keys (wrong / expired / revoked / other service / no scope), search and paging, locked and trashed entries, other-account isolation, creates
  (plan limit, duplicates, hourly cap) and function permissions.
* Protocol: serves both MCP eras on one endpoint, statelessly: the modern one (2026-07-28: no handshake, version in every request's `_meta`,
  `server/discover`) and the legacy one (`initialize`, 2025-11-25 and earlier). Only tools are offered.
