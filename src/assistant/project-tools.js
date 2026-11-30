const TASK_SELECT = `SELECT t.id,t.project_id,t.title,t.description,t.requirements,t.status,t.due_at,t.assignee_id,
  assigned.display_name AS assignee_name,
  ((SELECT count(*) FROM task_submissions s WHERE s.task_id=t.id)+(SELECT count(*) FROM task_submission_links l WHERE l.task_id=t.id))::int AS submission_count,
  GREATEST((SELECT max(s.submitted_at) FROM task_submissions s WHERE s.task_id=t.id),(SELECT max(l.submitted_at) FROM task_submission_links l WHERE l.task_id=t.id)) AS latest_submission_at
  FROM tasks t LEFT JOIN users assigned ON assigned.id=t.assignee_id`;

function createProjectTools({ pool, projectId, userId, now = () => new Date() }) {
  async function assertProjectAccess() {
    const member = await pool.query('SELECT 1 FROM project_members WHERE project_id=$1 AND user_id=$2', [projectId, userId]);
    if (!member.rowCount) {
      const error = new Error('PROJECT_NOT_FOUND');
      error.code = 'PROJECT_NOT_FOUND';
      throw error;
    }
  }
  async function readTasks(condition = '', params = []) {
    await assertProjectAccess();
    return (await pool.query(`${TASK_SELECT} WHERE t.project_id=$1 ${condition} ORDER BY t.due_at,t.created_at`, [projectId, ...params])).rows;
  }

  return {
    async getProjectTasks() { return readTasks(); },
    async getMyTasks() { return readTasks('AND t.assignee_id=$2', [userId]); },
    async getMemberTasks(memberId) {
      await assertProjectAccess();
      const membership = await pool.query('SELECT 1 FROM project_members WHERE project_id=$1 AND user_id=$2', [projectId, memberId]);
      if (!membership.rowCount) return [];
      return readTasks('AND t.assignee_id=$2', [memberId]);
    },
    async getProjectMembers() {
      await assertProjectAccess();
      return (await pool.query(`SELECT u.id,u.display_name FROM project_members pm JOIN users u ON u.id=pm.user_id
        WHERE pm.project_id=$1 ORDER BY u.display_name`, [projectId])).rows;
    },
    async getPendingSubmissions({ teamScope = false } = {}) {
      const who = teamScope ? '' : 'AND t.assignee_id=$2';
      const params = teamScope ? [] : [userId];
      return readTasks(`${who}
        AND NOT EXISTS(SELECT 1 FROM task_submissions s WHERE s.task_id=t.id)
        AND NOT EXISTS(SELECT 1 FROM task_submission_links l WHERE l.task_id=t.id)`, params);
    },
    async getUpcomingDeadlines({ days = 7, teamScope = true } = {}) {
      const safeDays = Math.max(1, Math.min(30, Number(days) || 7));
      const who = teamScope ? '' : 'AND t.assignee_id=$3';
      const params = teamScope ? [safeDays] : [safeDays, userId];
      return readTasks(`AND t.status<>'completed' AND t.due_at>=now() AND t.due_at<=now()+($2::int * interval '1 day') ${who}`, params);
    },
    async getOverdueTasks({ teamScope = true } = {}) {
      const who = teamScope ? '' : 'AND t.assignee_id=$2';
      return readTasks(`AND t.status<>'completed' AND t.due_at<now() ${who}`, teamScope ? [] : [userId]);
    },
    async getProjectDecisions({ limit = 10 } = {}) {
      await assertProjectAccess();
      const safeLimit = Math.max(1, Math.min(25, Number(limit) || 10));
      return (await pool.query(`SELECT i.id,i.title,i.details,i.created_at,i.reviewed_at,u.display_name AS approved_by,
          d.original_name,d.source_kind,
          (SELECT json_agg(json_build_object('lineNumber',e.line_number,'excerpt',e.excerpt) ORDER BY e.id) FROM record_analysis_evidence e WHERE e.item_id=i.id) AS evidence
        FROM record_analysis_items i JOIN record_analysis_drafts d ON d.id=i.draft_id
        LEFT JOIN users u ON u.id=i.reviewed_by
        WHERE i.project_id=$1 AND i.category='decision' AND i.status='approved'
        ORDER BY i.reviewed_at DESC NULLS LAST,i.created_at DESC LIMIT $2`, [projectId, safeLimit])).rows;
    },
    async getUnresolvedIssues({ limit = 10 } = {}) {
      await assertProjectAccess();
      const safeLimit = Math.max(1, Math.min(25, Number(limit) || 10));
      return (await pool.query(`SELECT i.id,i.category,i.title,i.details,i.created_at,i.reviewed_at,d.original_name,d.source_kind,
          (SELECT json_agg(json_build_object('lineNumber',e.line_number,'excerpt',e.excerpt) ORDER BY e.id) FROM record_analysis_evidence e WHERE e.item_id=i.id) AS evidence
        FROM record_analysis_items i JOIN record_analysis_drafts d ON d.id=i.draft_id
        WHERE i.project_id=$1 AND i.category IN ('issue','unresolved') AND i.status='approved'
        ORDER BY i.reviewed_at DESC NULLS LAST,i.created_at DESC LIMIT $2`, [projectId, safeLimit])).rows;
    },
    async getRecentRecords({ limit = 10 } = {}) {
      await assertProjectAccess();
      const safeLimit = Math.max(1, Math.min(25, Number(limit) || 10));
      return (await pool.query(`SELECT * FROM (
          SELECT r.id,'stored_file'::text AS record_type,r.original_name,r.status AS record_status,r.created_at,NULL::text AS source_kind
          FROM collaboration_records r WHERE r.project_id=$1
          UNION ALL
          SELECT d.id,'analysis_draft'::text,d.original_name,d.status,d.created_at,d.source_kind
          FROM record_analysis_drafts d WHERE d.project_id=$1
        ) records ORDER BY created_at DESC LIMIT $2`, [projectId, safeLimit])).rows;
    },
    async getTaskSubmissionStatus({ title }) {
      const tasks = await readTasks();
      const normalizedTitle = String(title || '').normalize('NFKC').toLocaleLowerCase('ko-KR').trim();
      if(!normalizedTitle)return {matches:[],task:null};
      const matches = tasks.filter((task) => task.title.normalize('NFKC').toLocaleLowerCase('ko-KR') === normalizedTitle
        || task.title.normalize('NFKC').toLocaleLowerCase('ko-KR').includes(normalizedTitle));
      if (matches.length !== 1) return { matches: matches.map((task) => ({ id: task.id, title: task.title })), task: null };
      const task = matches[0];
      await assertProjectAccess();
      const submissions = await pool.query(`SELECT submitted_at,is_late,'file'::text AS submission_type,original_name FROM task_submissions WHERE task_id=$1
        UNION ALL SELECT submitted_at,is_late,'link'::text,NULL::text FROM task_submission_links WHERE task_id=$1
        ORDER BY submitted_at DESC`, [task.id]);
      return { task, submissions: submissions.rows };
    },
    async getMyProfileName() {
      await assertProjectAccess();
      return (await pool.query('SELECT display_name FROM users WHERE id=$1', [userId])).rows[0]?.display_name || null;
    },
    now
  };
}

module.exports = { createProjectTools };
