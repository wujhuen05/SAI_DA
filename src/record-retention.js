const { requirePool } = require('./db/pool');
const { deleteObject } = require('./storage');

// STEP 4 may call this only after analysis and user approval. STEP 3 never invokes it.
async function removeOriginalAfterEvidenceApproval(recordId) {
  const pool = requirePool();
  const eligible = await pool.query(`SELECT r.id,r.object_key
    FROM collaboration_records r
    WHERE r.id=$1
      AND r.retention_state IN ('approved_evidence_verified','deletion_failed')
      AND r.analysis_completed_at IS NOT NULL
      AND r.approved_at IS NOT NULL AND r.approved_by IS NOT NULL
      AND r.evidence_verified_at IS NOT NULL
      AND EXISTS (SELECT 1 FROM collaboration_messages m WHERE m.record_id=r.id)`, [recordId]);
  if (!eligible.rowCount) return { deleted: false, retryable: false, reason: 'approval_or_evidence_not_verified' };
  const record = eligible.rows[0];
  await pool.query(`UPDATE collaboration_records SET retention_state='deletion_pending',
    delete_attempt_count=delete_attempt_count+1,last_delete_error=NULL WHERE id=$1`, [record.id]);
  try {
    await deleteObject(record.object_key);
    await pool.query(`UPDATE collaboration_records SET retention_state='deleted',original_deleted_at=now(),last_delete_error=NULL WHERE id=$1`, [record.id]);
    return { deleted: true, retryable: false };
  } catch {
    await pool.query(`UPDATE collaboration_records SET retention_state='deletion_failed',last_delete_error='Supabase Storage delete failed' WHERE id=$1`, [record.id]);
    return { deleted: false, retryable: true };
  }
}

module.exports = { removeOriginalAfterEvidenceApproval };
