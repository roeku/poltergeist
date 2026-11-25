import { ApprovalTokenError, ToolError, verifyApprovalToken, type Db } from '@poltergeist/shared';
import { requireDraft, transition, type DraftRow } from './domain/drafts.ts';
import { approvalBlocker } from './domain/options.ts';

/**
 * Verification order: signature, expiry, approving user, replay, stale content, then state.
 * The jti is consumed in the same transaction as the state change.
 */
export function approveWithToken(db: Db, key: string | undefined, token: string, now = Date.now(), user = 'local'): DraftRow {
  if (!key) throw new ToolError('APPROVAL_INVALID', 'Approvals are not enabled in this process');
  let claims;
  try {
    claims = verifyApprovalToken(key, token, now, user);
  } catch (e) {
    if (e instanceof ApprovalTokenError) throw new ToolError('APPROVAL_INVALID', `Approval token rejected (${e.reason})`);
    throw e;
  }
  return db.transaction(() => {
    const used = db.prepare('SELECT 1 FROM used_tokens WHERE jti = ?').get(claims.jti);
    if (used) throw new ToolError('APPROVAL_INVALID', 'Approval token already used');
    const d = requireDraft(db, claims.draft);
    if (d.content_hash !== claims.h || d.rev !== claims.rev) {
      throw new ToolError('STALE_APPROVAL', 'The draft changed after it was shown. Review the new version and approve again.');
    }
    const blocker = approvalBlocker(d.platform, d.options);
    if (blocker) throw new ToolError('INVALID_INPUT', blocker, { fields: [{ field: 'options.privacy_level', reason: 'required' }] });
    db.prepare('INSERT INTO used_tokens (jti, draft_id, used_at) VALUES (?,?,?)').run(claims.jti, d.id, now);
    return transition(db, d.id, 'approve', 'user', { expectedRev: claims.rev, detail: { jti: claims.jti }, now });
  }).immediate();
}
