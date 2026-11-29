import { board } from '../api/board'
import { patternKey } from '../stores/useLibrary'
import { useStatus } from '../stores/useStatus'
import { atLeast } from './version'

/** Firmware that adds each uploaded pattern to /patterns/index.json itself
 * (in place, PatternManifest), so an `add` needs no rewrite from the app. */
export const SELF_LISTING_MIN_FW = 'v0.2.3'
/** Firmware that also cuts a deleted pattern out of it (in place), so a
 * `remove` needs no rewrite either. v0.2.10-rc1/rc2 rank below it and don't. */
export const SELF_UNLISTING_MIN_FW = 'v0.2.10'

/**
 * Keep the on-card pattern catalog (/patterns/index.json) in step with app
 * pushes and deletes. The firmware serves that file VERBATIM from
 * /sand_patterns when it exists, so a push that doesn't update it produces a
 * pattern that vanishes from the app after the next cold start (the
 * optimistic in-memory update doesn't survive a manifest re-read).
 *
 * Rules that keep this safe:
 * - Only ever MODIFY an existing manifest. If the card has none, the
 *   firmware live-lists /patterns and finds the pushed file anyway —
 *   creating a manifest here (with only what we know about) would hide
 *   every other pattern on the card.
 * - If the manifest can't be read or parsed, write nothing.
 * - Existing entries are preserved byte-for-byte (they may carry path
 *   prefixes from other tools); membership tests compare normalized keys.
 */

/** Apply an add (one name or several: a hub sync adds its files at once) or a remove to manifest entries; null → no write needed. */
export function applyManifestChange(
  entries: unknown,
  change: { add?: string | string[]; remove?: string }
): string[] | null {
  if (!Array.isArray(entries)) return null
  const keys = entries.filter((e): e is string => typeof e === 'string')

  if (change.add) {
    const have = new Set(keys.map(patternKey))
    const added = (Array.isArray(change.add) ? change.add : [change.add]).map(patternKey).filter((k) => !have.has(k) && have.add(k))
    return added.length ? [...keys, ...added] : null
  }
  if (change.remove) {
    const removeKey = patternKey(change.remove)
    const next = keys.filter((e) => patternKey(e) !== removeKey)
    return next.length === keys.length ? null : next
  }
  return null
}

/**
 * Best-effort read-modify-write of the card's catalog after a push/delete.
 * `name` is the pattern's key relative to /patterns (e.g. "star.thr" or
 * "custom_patterns/x.thr"). Never throws — a failed catalog update must not
 * fail the push/delete that already succeeded; the SD Card Pattern Manager
 * can always reconcile drift later. `strict` throws a failed read (other than
 * the card having no manifest) or write instead, so a caller can retry: a hub
 * sync's one write carries every file it sent.
 *
 * An `add` is skipped on firmware >= SELF_LISTING_MIN_FW and a `remove` on
 * firmware >= SELF_UNLISTING_MIN_FW: the table already did it, and the rewrite
 * cost a full catalog read plus a re-upload (~58 KB each way on a full card).
 */
export async function updateTableManifest(
  base: string,
  change: { add?: string | string[]; remove?: string },
  { strict = false } = {}
): Promise<void> {
  const polled = useStatus.getState()
  const selfMin = change.add ? SELF_LISTING_MIN_FW : SELF_UNLISTING_MIN_FW
  if (polled.base === base && atLeast(polled.status?.fw, selfMin)) return
  let text: string
  try {
    text = await board.patternManifest(base)
  } catch (e) {
    // No manifest on the card (404) or unreachable — nothing to maintain.
    if (strict && !(e instanceof Error && e.message === 'HTTP 404')) throw e
    return
  }

  let next: string[] | null
  try {
    next = applyManifestChange(JSON.parse(text), change)
  } catch {
    return // unparseable — don't clobber whatever is there
  }
  if (!next) return

  try {
    await board.uploadTextFile(base, '/patterns/index.json', JSON.stringify(next))
  } catch (e) {
    if (strict) throw e
    console.warn('Could not update the on-card pattern catalog', e)
  }
}
