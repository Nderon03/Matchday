# Letproof evidence architecture and verification specification (v1)

This document lets anyone check a Letproof bundle without trusting Letproof, and explains exactly what a successful check does and does not establish.

## Guarantees and non-guarantees

| Property | How it is achieved | What it does NOT establish |
|---|---|---|
| **Integrity**: an entry and its files are unchanged since sealing | SHA-256 over the exact canonical text, which includes every file's SHA-256 | That the content is true |
| **Ordering and completeness of a ledger** | Gapless sequence numbers plus a hash link to the previous entry | That nothing happened that was not recorded |
| **Server time of recording** | `recorded_at` is set by the database, never accepted from a client | That the human-declared `occurred_at` is correct (both are always shown) |
| **Existence no later than time T** | Merkle root timestamped through OpenTimestamps and committed to Bitcoin | Anything before the root was submitted |
| **Observed delivery** | Server records when a file became available in the tenant portal, was first downloaded, and when the tenant pressed "I have received this" | Valid legal service of a notice |
| **Authorship** | The server records the authenticated member or the portal name chosen by the tenant | Identity beyond the account or link holder |

Admissibility and weight are always for the court, tribunal or adjudicator.

## Enforcement inside Letproof

These rules are enforced by the database and covered by `tests/integration/db.test.ts`:
- `evidence_events`, `documents`, `compliance_records` and `access_log` reject every `UPDATE`, and every `DELETE` except inside an audited erasure (`purge_property` / `purge_workspace`, logged in `erasure_log`). This applies even to the database owner.
- Clients cannot insert events directly. Every write goes through `SECURITY DEFINER` functions that set the actor, the server time and the ledger position.
- `verify_ledger` recomputes every hash and link, and checks that the visible columns equal the sealed canonical text. This catches edits that bypass the triggers.
- Uploads are hashed in the browser, stored through a one-time URL, then downloaded and re-hashed by the server before the document is created. A mismatch is refused.
- Corrections are new `annotation` entries that reference the original. Originals never change.

## Canonical entry format

Each entry stores `canonical`: a UTF-8 JSON text with keys in exactly this order. `hash = SHA-256(canonical)` as lowercase hex.

```
{"v":1,"ledger":"<property uuid>","seq":<n>,"id":"<uuid>","tenancy":"<uuid>"|null,"kind":"<kind>",
 "nature":"original"|"annotation"|"system","occurred_at":"YYYY-MM-DDTHH:MM:SS.ffffffZ",
 "recorded_at":"YYYY-MM-DDTHH:MM:SS.ffffffZ","actor":{"type":"member"|"tenant"|"system","user":"<uuid>"|null,"label":"<text>"},
 "title":"<text>","body":"<text>","data":"<JSON text>",
 "files":[{"id":"<uuid>","sha256":"<hex>","name":"<text>","size":<bytes>,"mime":"<type>"}, ...],
 "annotates":"<uuid>"|null,"prev":"<hex hash of entry seq-1>"|null}
```

Verifiers never need to rebuild this text. They hash the stored string exactly as given.

## Merkle anchoring

Hourly, every entry not yet anchored becomes a leaf:
- `leaf = SHA-256(0x00 ‖ entry_hash_bytes)`
- `node = SHA-256(0x01 ‖ left ‖ right)`
- An odd node at the end of a level is promoted unchanged.

Each entry's proof is a list of `{side: "L"|"R", hash}` steps from leaf to root, where `side` is the position of the sibling. The 32-byte root is submitted to public OpenTimestamps calendars. The resulting `.ots` file is a detached timestamp for that digest. Pending proofs are upgraded once the calendar commits to a Bitcoin block.

Independent check: `ots verify -d <root-hex> proof.ots` with the [OpenTimestamps client](https://github.com/opentimestamps/opentimestamps-client).

## Bundle manifest (`letproof-bundle/1`)

The manifest is attached inside the PDF and supplied alongside it:

```
{ format, generated_at, bundle:{code,purpose,verify_url}, ledger:{id,head_seq,head_hash,jurisdiction},
  scope:{tenancy_id,event_count,excluded_seqs[]},
  events:[{seq,id,hash,canonical,anchor:{root,proof[]}|null}],
  files:[{id,sha256,name,size,mime,exhibit,embedded}],
  anchors:[{root,status,bitcoin_block_height,anchored_at,ots_base64}] }
```

`excluded_seqs` lists ledger entries left out of a purpose-specific bundle, so omissions are visible rather than hidden.

The **manifest fingerprint** registered with the bundle code is `SHA-256(JSON.stringify(core))`, where `core` is `{format, generated_at, bundle, ledger, scope, events:[{seq,id,hash,canonical}], files:[{id,sha256,name,size,mime,exhibit}]}` in that key order. Anchor status is excluded because it improves over time.

## How to verify

1. **Online:** open `/verify`, enter the bundle code (public metadata only: no names, addresses or content) and upload the manifest. Checks run in the browser.
2. **Offline:** run `node scripts/verify-bundle.mjs letproof-manifest-CODE.json [folder-of-originals]`. It needs no dependencies and no network, and writes the `.ots` files.
3. **For each entry:**
   - `SHA-256(canonical) == hash`.
   - The parsed `seq`, `id` and `ledger` match.
   - `prev` equals the previous entry's hash when both are present.
   - Each file's fingerprint matches the file list.
   - The Merkle proof leads to a listed root.
4. **For each exhibit:** SHA-256 of the original file equals its listed fingerprint.
