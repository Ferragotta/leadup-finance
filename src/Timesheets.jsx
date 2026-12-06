import React, { useEffect, useState } from "react";
import { Plus, X } from "lucide-react";
import API_BASE from "./api.js";
import "./styles.css";

async function apiRequest(path, token, options = {}) {
  const headers = { Authorization: `Bearer ${token}`, ...options.headers };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) })
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "Timesheet request failed");
  return body;
}

function localDateString() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function minutesLabel(minutes) {
  const hours = Math.floor(minutes / 60);
  const remaining = minutes % 60;
  return [hours ? `${hours}h` : "", remaining ? `${remaining}m` : ""].filter(Boolean).join(" ") || "0m";
}

function statusLabel(status) {
  return ({
    DRAFT: "Draft",
    SUBMITTED: "Submitted",
    ED_REVIEW: "Executive review",
    RETURNED: "Returned",
    APPROVED: "Approved"
  })[status] || status;
}

export default function Timesheets({ accessToken, role }) {
  const isEmployee = role === "Employee";
  const isDirector = role === "Director";
  const queuePath = isEmployee
    ? "/timesheets/mine"
    : isDirector ? "/timesheets/director-queue" : "/timesheets/ed-queue";
  const [timesheets, setTimesheets] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [saving, setSaving] = useState(false);
  const [actingId, setActingId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [retry, setRetry] = useState(0);
  const [editor, setEditor] = useState(null);
  const [selected, setSelected] = useState(null);
  const [reason, setReason] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      setLoading(true);
      setError("");
      try {
        const [page, options] = await Promise.all([
          apiRequest(`${queuePath}?limit=50`, accessToken, { signal: controller.signal }),
          isEmployee
            ? apiRequest("/timesheets/options", accessToken, { signal: controller.signal })
            : Promise.resolve(null)
        ]);
        if (controller.signal.aborted) return;
        setTimesheets(page.timesheets);
        setNextCursor(page.nextCursor);
        if (options) setDepartments(options.departments);
      } catch (loadError) {
        if (!controller.signal.aborted) setError(loadError.message || "Unable to load timesheets");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [accessToken, isEmployee, queuePath, retry]);

  const currentDepartment = editor
    ? departments.find(department => department.id === editor.departmentId)
    : null;
  const totalMinutes = editor?.activities.reduce((total, activity) => total + (Number(activity.minutesSpent) || 0), 0) || 0;
  const submittedBefore = Boolean(editor?.submittedAt) || editor?.status === "RETURNED";

  function openEditor(timesheet = null) {
    const departmentId = timesheet?.department?.id || departments[0]?.id || "";
    setEditor({
      id: timesheet?.id || null,
      submittedAt: timesheet?.submittedAt || null,
      status: timesheet?.status || "DRAFT",
      workDate: timesheet?.workDate || localDateString(),
      departmentId,
      activities: timesheet?.activities.map(activity => ({
        projectId: activity.project.id,
        description: activity.description,
        minutesSpent: String(activity.minutesSpent)
      })) || []
    });
    setError("");
    setNotice("");
  }

  function closeEditor() {
    setEditor(null);
  }

  function updateActivity(index, field, value) {
    setEditor(current => ({
      ...current,
      activities: current.activities.map((activity, activityIndex) =>
        activityIndex === index ? { ...activity, [field]: value } : activity
      )
    }));
  }

  function changeDepartment(departmentId) {
    const nextDepartment = departments.find(department => department.id === departmentId);
    setEditor(current => ({
      ...current,
      departmentId,
      activities: current.activities.map(activity => ({
        ...activity,
        projectId: nextDepartment?.projects[0]?.id || ""
      }))
    }));
  }

  function addActivity() {
    setEditor(current => ({
      ...current,
      activities: [...current.activities, {
        projectId: currentDepartment?.projects[0]?.id || "",
        description: "",
        minutesSpent: "60"
      }]
    }));
  }

  function removeActivity(index) {
    setEditor(current => ({
      ...current,
      activities: current.activities.filter((_, activityIndex) => activityIndex !== index)
    }));
  }

  async function persistEditor() {
    if (!editor) throw new Error("Open a timesheet draft first");
    const activities = editor.activities.map(activity => ({
      projectId: activity.projectId,
      description: activity.description.trim(),
      minutesSpent: Number(activity.minutesSpent)
    }));
    if (activities.some(activity =>
      !activity.projectId || !activity.description
      || !Number.isInteger(activity.minutesSpent)
      || activity.minutesSpent < 1 || activity.minutesSpent > 1440
    )) {
      throw new Error("Complete each activity with a project, description and valid minutes.");
    }
    if (activities.reduce((total, activity) => total + activity.minutesSpent, 0) > 1440) {
      throw new Error("Total activity time cannot exceed 24 hours.");
    }
    const payload = {
      workDate: editor.workDate,
      departmentId: editor.departmentId,
      activities
    };
    const saved = await apiRequest(
      editor.id ? `/timesheets/${editor.id}` : "/timesheets",
      accessToken,
      { method: editor.id ? "PUT" : "POST", body: payload }
    );
    const timesheet = saved.timesheet;
    setEditor(current => ({
      ...current,
      id: timesheet.id,
      submittedAt: timesheet.submittedAt,
      status: timesheet.status
    }));
    setTimesheets(current => {
      const exists = current.some(item => item.id === timesheet.id);
      return exists
        ? current.map(item => item.id === timesheet.id ? timesheet : item)
        : [timesheet, ...current];
    });
    return timesheet;
  }

  async function saveDraft(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const timesheet = await persistEditor();
      setNotice(`Draft for ${timesheet.workDate} saved.`);
    } catch (saveError) {
      setError(saveError.message || "Unable to save draft");
    } finally {
      setSaving(false);
    }
  }

  async function submitTimesheet(event) {
    event.preventDefault();
    if (!editor?.activities.length) {
      setError("Add at least one activity before submitting.");
      return;
    }
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const saved = await persistEditor();
      const result = await apiRequest(`/timesheets/${saved.id}/submit`, accessToken, {
        method: "PATCH",
        body: {}
      });
      setTimesheets(current => current.map(item => item.id === result.timesheet.id ? result.timesheet : item));
      setNotice(`Timesheet for ${result.timesheet.workDate} submitted.`);
      setEditor(null);
    } catch (submitError) {
      setError(submitError.message || "Unable to submit timesheet");
    } finally {
      setSaving(false);
    }
  }

  async function loadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    setError("");
    try {
      const page = await apiRequest(`${queuePath}?limit=50&cursor=${encodeURIComponent(nextCursor)}`, accessToken);
      setTimesheets(current => [...current, ...page.timesheets]);
      setNextCursor(page.nextCursor);
    } catch (loadError) {
      setError(loadError.message || "Unable to load more timesheets");
    } finally {
      setLoadingMore(false);
    }
  }

  async function reviewTimesheet(action) {
    if (!selected) return;
    if (action === "return" && !reason.trim()) {
      setError("Enter a reason before returning this timesheet.");
      return;
    }
    setActingId(selected.id);
    setError("");
    setNotice("");
    try {
      const path = isDirector
        ? `/timesheets/${selected.id}/director/${action}`
        : `/timesheets/${selected.id}/ed/${action}`;
      const body = action === "return" ? { reason: reason.trim() } : {};
      await apiRequest(path, accessToken, { method: "PATCH", body });
      setTimesheets(current => current.filter(item => item.id !== selected.id));
      setNotice(action === "return" ? "Timesheet returned with your reason." : "Timesheet review completed.");
      setSelected(null);
      setReason("");
    } catch (reviewError) {
      setError(reviewError.message || "Unable to complete timesheet review");
    } finally {
      setActingId("");
    }
  }

  return <>
    <div className="panel">
      <div className="panel-title">
        <div>
          <h3>{isEmployee ? "My timesheets" : isDirector ? "Department timesheet review" : "Organisation timesheet review"}</h3>
          <p>{isEmployee ? "Save daily work as a draft, then submit it for review." : isDirector ? "Submitted timesheets from your assigned departments." : "Timesheets forwarded by Directors across the organisation."}</p>
        </div>
        {isEmployee && <button className="primary-btn" onClick={() => openEditor()} disabled={loading || !departments.length}>
          <Plus size={16}/> New timesheet
        </button>}
      </div>
      {error && <div className="info-note" role="alert">{error}</div>}
      {notice && <div className="info-note" role="status">{notice}</div>}

      {loading
        ? <div className="empty" role="status">Loading timesheets…</div>
        : error && timesheets.length === 0
          ? <div className="empty"><p>Unable to load timesheets.</p><button className="secondary-btn" onClick={() => setRetry(value => value + 1)}>Retry</button></div>
          : timesheets.length === 0
            ? <div className="empty">{isEmployee ? "No timesheets yet. Create a draft to get started." : "No timesheets are awaiting your review."}</div>
            : <div className="table-wrap">
              <table>
                <thead><tr><th>WORK DATE</th>{!isEmployee && <th>EMPLOYEE</th>}<th>DEPARTMENT</th><th>ACTIVITIES</th><th>STATUS</th><th></th></tr></thead>
                <tbody>{timesheets.map(timesheet => <tr key={timesheet.id}>
                  <td>{timesheet.workDate || "—"}</td>
                  {!isEmployee && <td>{timesheet.employee.name}</td>}
                  <td>{timesheet.department?.name || "—"}</td>
                  <td>{timesheet.activities.length} · {minutesLabel(timesheet.activities.reduce((total, activity) => total + activity.minutesSpent, 0))}</td>
                  <td><span className={`status ${timesheet.status === "APPROVED" ? "success" : timesheet.status === "RETURNED" ? "danger" : "warning"}`}><i/>{statusLabel(timesheet.status)}</span></td>
                  <td>{isEmployee
                    ? ["DRAFT", "RETURNED"].includes(timesheet.status)
                      ? <button className="secondary-btn" onClick={() => openEditor(timesheet)}>Edit draft</button>
                      : <button className="secondary-btn" onClick={() => setSelected(timesheet)}>View</button>
                    : <button className="secondary-btn" onClick={() => {setSelected(timesheet);setReason("");}}>Review</button>}
                  </td>
                </tr>)}</tbody>
              </table>
            </div>}
      {nextCursor && !loading && <div className="modal-actions"><button className="secondary-btn" onClick={loadMore} disabled={loadingMore}>{loadingMore?"Loading…":"Load more"}</button></div>}
      {isEmployee && departments.length === 0 && !loading && <div className="info-note">No assigned department is available for timesheets. Contact the Executive Director.</div>}
    </div>

    {editor && <div className="modal-backdrop" onClick={closeEditor}>
      <form className="modal form-modal" onSubmit={saveDraft} onClick={event => event.stopPropagation()}>
        <div className="modal-head">
          <div><div className="eyebrow">EMPLOYEE WORKSPACE</div><h2>{editor.id ? "Edit timesheet draft" : "New timesheet draft"}</h2></div>
          <button type="button" className="icon-btn" onClick={closeEditor}><X/></button>
        </div>
        {editor.status === "RETURNED" && <div className="info-note">This timesheet was returned. Update it and submit again.</div>}
        <div className="form-row">
          <label>Work date<input type="date" required disabled={submittedBefore} value={editor.workDate} onChange={event => setEditor({...editor,workDate:event.target.value})}/></label>
          <label>Department<select required disabled={submittedBefore} value={editor.departmentId} onChange={event => changeDepartment(event.target.value)}>
            {departments.map(department=><option key={department.id} value={department.id}>{department.name}</option>)}
          </select></label>
        </div>
        {editor.activities.map((activity,index)=><div className="form-row" key={`activity-${index}`}>
          <label>Project<select required value={activity.projectId} onChange={event => updateActivity(index,"projectId",event.target.value)}>
            <option value="" disabled>Select a project</option>
            {(currentDepartment?.projects||[]).map(project=><option key={project.id} value={project.id}>{project.name} ({project.code})</option>)}
          </select></label>
          <label>Minutes<input required type="number" min="1" max="1440" step="1" value={activity.minutesSpent} onChange={event => updateActivity(index,"minutesSpent",event.target.value)}/></label>
          <label>Description<input required maxLength={1000} value={activity.description} onChange={event => updateActivity(index,"description",event.target.value)}/></label>
          <button type="button" className="danger-btn" onClick={() => removeActivity(index)}>Remove activity</button>
        </div>)}
        <div className="list-toolbar">
          <button type="button" className="secondary-btn" onClick={addActivity} disabled={!currentDepartment?.projects.length}><Plus size={15}/> Add activity</button>
          <span className="muted">Total: {minutesLabel(totalMinutes)} / 24h</span>
        </div>
        {!currentDepartment?.projects.length && <div className="info-note">No projects are assigned to this department. Drafts can still be saved, but activities require an assigned project.</div>}
        <div className="modal-actions">
          <button type="button" className="secondary-btn" onClick={closeEditor}>Close</button>
          <button type="submit" className="secondary-btn" disabled={saving}>{saving?"Saving…":"Save draft"}</button>
          <button type="button" className="primary-btn" disabled={saving||!editor.activities.length} onClick={submitTimesheet}>{saving?"Submitting…":"Submit timesheet"}</button>
        </div>
      </form>
    </div>}

    {!isEmployee && selected && <div className="modal-backdrop" onClick={() => setSelected(null)}>
      <div className="modal" onClick={event => event.stopPropagation()}>
        <div className="modal-head">
          <div><div className="eyebrow">{isDirector?"DIRECTOR REVIEW":"EXECUTIVE REVIEW"}</div><h2>{selected.employee.name}</h2></div>
          <button className="icon-btn" onClick={() => setSelected(null)}><X/></button>
        </div>
        <div className="detail-grid">
          <div><small>Work date</small><b>{selected.workDate}</b></div>
          <div><small>Department</small><b>{selected.department.name}</b></div>
          <div><small>Status</small><b>{statusLabel(selected.status)}</b></div>
          <div><small>Activities</small><b>{selected.activities.length}</b></div>
        </div>
        <div className="table-wrap"><table><thead><tr><th>PROJECT</th><th>ACTIVITY</th><th>TIME</th></tr></thead>
          <tbody>{selected.activities.map(activity=><tr key={activity.id}>
            <td>{activity.project.name}</td><td>{activity.description}</td><td>{minutesLabel(activity.minutesSpent)}</td>
          </tr>)}</tbody>
        </table></div>
        <label>Reason for return<textarea rows="3" maxLength={2000} value={reason} onChange={event => setReason(event.target.value)} placeholder="Required when returning a timesheet."/></label>
        <div className="modal-actions">
          <button className="secondary-btn" onClick={() => setSelected(null)}>Close</button>
          {isDirector
            ? <>
              <button className="danger-btn" disabled={actingId===selected.id||!reason.trim()} onClick={() => reviewTimesheet("return")}>{actingId===selected.id?"Working…":"Return"}</button>
              <button className="primary-btn" disabled={actingId===selected.id} onClick={() => reviewTimesheet("forward")}>{actingId===selected.id?"Working…":"Forward to Executive Director"}</button>
            </>
            : <>
              <button className="danger-btn" disabled={actingId===selected.id||!reason.trim()} onClick={() => reviewTimesheet("return")}>{actingId===selected.id?"Working…":"Return"}</button>
              <button className="primary-btn" disabled={actingId===selected.id} onClick={() => reviewTimesheet("approve")}>{actingId===selected.id?"Working…":"Approve"}</button>
            </>}
        </div>
      </div>
    </div>}

    {isEmployee && selected && <div className="modal-backdrop" onClick={() => setSelected(null)}>
      <div className="modal" onClick={event => event.stopPropagation()}>
        <div className="modal-head"><div><div className="eyebrow">TIMESHEET DETAILS</div><h2>{selected.workDate}</h2></div><button className="icon-btn" onClick={() => setSelected(null)}><X/></button></div>
        <p className="muted">{selected.department?.name} · {statusLabel(selected.status)}</p>
        {selected.currentReturnReason&&<div className="info-note" role="status">Return reason: {selected.currentReturnReason}</div>}
        <div className="table-wrap"><table><thead><tr><th>PROJECT</th><th>ACTIVITY</th><th>TIME</th></tr></thead>
          <tbody>{selected.activities.map(activity=><tr key={activity.id}><td>{activity.project.name}</td><td>{activity.description}</td><td>{minutesLabel(activity.minutesSpent)}</td></tr>)}</tbody>
        </table>{!selected.activities.length&&<div className="empty">No activities have been added to this draft.</div>}</div>
        <div className="modal-actions"><button className="secondary-btn" onClick={() => setSelected(null)}>Close</button></div>
      </div>
    </div>}
  </>;
}
