import React, { useState, useEffect, useCallback } from "react";
import Timesheets from "./Timesheets.jsx";
import API_BASE from "./api.js";
import {
  LayoutDashboard, Wallet, FileText, ClipboardList, CheckSquare, FolderKanban,
  ChartNoAxesCombined, Users, Settings, Search, Bell, ChevronDown, Plus,
  ArrowDownLeft, ArrowUpRight, Clock3, CheckCircle2, XCircle, Eye, Download,
  Filter, MoreHorizontal, Menu, X, Building2, CalendarDays,
  ShieldCheck, LogOut, CircleDollarSign, ReceiptText, TrendingUp, Landmark,
  Printer, Download as DownloadIcon, ChevronLeft, ChevronRight, BarChart2, FileSpreadsheet
} from "lucide-react";
import "./styles.css";
import "./user-management.css";

const money = n => "₦" + Number(n).toLocaleString("en-NG");
const nav = [
  ["Overview", LayoutDashboard], ["Cashbook", Wallet], ["Payment Requests", ClipboardList],
  ["Approvals", CheckSquare], ["Payment Vouchers", FileText], ["Timesheets", Clock3],
  ["Reports", BarChart2], ["Settings", Settings], ["User Management", Users]
];
function Status({value}) {
  const cls = value === "Paid" || value === "Approved" ? "success" : value === "Returned" || value === "Rejected" ? "danger" : value === "ED approval" ? "purple" : "warning";
  return <span className={`status ${cls}`}><i />{value}</span>;
}
function Metric({label,value,sub,icon:Icon,tone="blue"}) {
  return <div className="metric"><div className={`metric-icon ${tone}`}><Icon size={19}/></div><div className="metric-label">{label}</div><div className="metric-value">{value}</div><div className="metric-sub">{sub}</div></div>;
}
function PasswordChangeScreen({accessToken,onComplete}) {
  const [form,setForm] = useState({currentPassword:"",newPassword:"",confirmPassword:""});
  const [error,setError] = useState("");
  const [loading,setLoading] = useState(false);
  const submit = async event => {
    event.preventDefault();
    setError("");
    if (form.newPassword !== form.confirmPassword) {
      setError("New passwords do not match.");
      return;
    }
    setLoading(true);
    try {
      const response = await fetch(`${API_BASE}/auth/change-password`, {
        method:"POST",
        headers:{"Authorization":`Bearer ${accessToken}`,"Content-Type":"application/json"},
        credentials:"include",
        body:JSON.stringify({currentPassword:form.currentPassword,newPassword:form.newPassword})
      });
      const body = await response.json().catch(()=>({}));
      if (!response.ok) throw new Error(body.error || "Unable to change password");
      onComplete(body);
    } catch (submitError) {
      setError(submitError.message || "Unable to change password");
    } finally {
      setLoading(false);
    }
  };
  return <div className="app-shell"><div className="content" style={{maxWidth:480,margin:"80px auto"}}>
    <div className="panel">
      <div className="panel-title"><div><h3>Change your password</h3><p>You must set a new password before accessing LeadUp Finance.</p></div></div>
      <form onSubmit={submit} className="form-modal" style={{boxShadow:"none",padding:0}}>
        {error && <div className="info-note" role="alert" style={{color:"#C65D56"}}>{error}</div>}
        <label>Current password<input required type="password" autoComplete="current-password" maxLength={128} value={form.currentPassword} onChange={event=>setForm({...form,currentPassword:event.target.value})}/></label>
        <label>New password<input required type="password" autoComplete="new-password" minLength={12} maxLength={128} value={form.newPassword} onChange={event=>setForm({...form,newPassword:event.target.value})}/></label>
        <label>Confirm new password<input required type="password" autoComplete="new-password" minLength={12} maxLength={128} value={form.confirmPassword} onChange={event=>setForm({...form,confirmPassword:event.target.value})}/></label>
        <p className="muted">Use at least 12 characters. Your current password is required to continue.</p>
        <div className="modal-actions"><button className="primary-btn" type="submit" disabled={loading}>{loading?"Changing password…":"Change password"}</button></div>
      </form>
    </div>
  </div></div>;
}
function App() {
  const [authUser,setAuthUser] = useState(null);
  const [accessToken,setAccessToken] = useState(null);
  const [authLoading,setAuthLoading] = useState(true);
  const [authError,setAuthError] = useState("");
  const [loginForm,setLoginForm] = useState({email:"",password:"",show:false});
  const [loggingIn,setLoggingIn] = useState(false);
  const [page,setPage] = useState("Overview");
  const [requests,setRequests] = useState([]);
  const [requestsLoading,setRequestsLoading] = useState(false);
  const [requestError,setRequestError] = useState("");
  const [requestNotice,setRequestNotice] = useState("");
  const [requestOptions,setRequestOptions] = useState([]);
  const [requestOptionsLoading,setRequestOptionsLoading] = useState(false);
  const [query,setQuery] = useState("");
  const [selected,setSelected] = useState(null);
  const [showForm,setShowForm] = useState(false);
  const [mobileNav,setMobileNav] = useState(false);
  const [form,setForm] = useState({title:"",department:"",project:"",amount:"",purpose:""});
  const [decisionReason,setDecisionReason] = useState("");
  const [requestActionLoading,setRequestActionLoading] = useState(false);
  const [requestFilters,setRequestFilters] = useState({status:"",department:"",dateFrom:"",dateTo:""});
  const [showFilters,setShowFilters] = useState(false);

  const fetchRequests = useCallback(async () => {
    if (!accessToken || authUser?.mustChangePassword) {
      setRequests([]);
      return;
    }
    const controller = new AbortController();
    setRequestsLoading(true);
    setRequestError("");
    try {
      const params = new URLSearchParams();
      if (requestFilters.status) params.set("status", requestFilters.status);
      if (requestFilters.department) params.set("department", requestFilters.department);
      if (requestFilters.dateFrom) params.set("dateFrom", requestFilters.dateFrom);
      if (requestFilters.dateTo) params.set("dateTo", requestFilters.dateTo);
      const response = await fetch(`${API_BASE}/requests?${params.toString()}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: controller.signal
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "Unable to load payment requests");
      setRequests(body.requests);
    } catch (error) {
      if (error.name !== "AbortError") setRequestError(error.message || "Unable to load payment requests");
    } finally {
      if (!controller.signal.aborted) setRequestsLoading(false);
    }
    return () => controller.abort();
  }, [accessToken, authUser?.mustChangePassword, requestFilters]);

  useEffect(() => {
    fetchRequests();
  }, [fetchRequests]);

  useEffect(() => {
    if (!accessToken || authUser?.mustChangePassword) {
      setRequestOptions([]);
      return;
    }
    const controller = new AbortController();
    (async () => {
      setRequestOptionsLoading(true);
      try {
        const response = await fetch(`${API_BASE}/timesheets/options`, {
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: controller.signal
        });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.error || "Unable to load assigned projects");
        setRequestOptions(body.departments || []);
      } catch (error) {
        if (error.name !== "AbortError") setRequestError(error.message || "Unable to load assigned projects");
      } finally {
        if (!controller.signal.aborted) setRequestOptionsLoading(false);
      }
    })();
    return () => controller.abort();
  }, [accessToken, authUser?.mustChangePassword]);

  useEffect(() => {
    (async () => {
      try {
        const r = await fetch(`${API_BASE}/auth/refresh`, { method:"POST", credentials:"include" });
        if (r.ok) {
          const j = await r.json();
          setAccessToken(j.accessToken);
          const me = await fetch(`${API_BASE}/auth/me`, { headers: { Authorization: `Bearer ${j.accessToken}` } });
          if (me.ok) { const m = await me.json(); setAuthUser(m.user); }
        }
      } catch {}
      setAuthLoading(false);
    })();
  }, []);

  const login = async (e) => {
    e.preventDefault();
    setLoggingIn(true); setAuthError("");
    try {
      const r = await fetch(`${API_BASE}/auth/login`, { method:"POST", headers:{"Content-Type":"application/json"}, credentials:"include", body: JSON.stringify({email:loginForm.email,password:loginForm.password}) });
      if (!r.ok) { const j = await r.json().catch(()=>({})); setAuthError(j.error||"Login failed"); setLoggingIn(false); return; }
      const j = await r.json();
      setAccessToken(j.accessToken);
      setAuthUser(j.user);
    } catch { setAuthError("Network error"); }
    setLoggingIn(false);
  };
  const logout = async () => {
    await fetch(`${API_BASE}/auth/logout`, { method:"POST", credentials:"include" });
    setAccessToken(null); setAuthUser(null);
  };

  if (authLoading) return <div className="app-shell"><div className="content"><p>Loading session…</p></div></div>;
  if (!authUser) return <div className="app-shell"><div className="content" style={{maxWidth:420,margin:"80px auto"}}>
    <div className="panel">
      <div className="panel-title"><div><h3>LeadUp Foundation</h3><p>Sign in with your company account.</p></div></div>
      <form onSubmit={login} className="form-modal" style={{boxShadow:"none",padding:0}}>
        {authError && <div className="info-note" style={{color:"#C65D56"}}>{authError}</div>}
        <label>Email<input required type="email" value={loginForm.email} onChange={e=>setLoginForm({...loginForm,email:e.target.value})}/></label>
        <label>Password<div style={{display:"flex",gap:8}}><input required type={loginForm.show?"text":"password"} value={loginForm.password} onChange={e=>setLoginForm({...loginForm,password:e.target.value})} style={{flex:1}}/><button type="button" className="secondary-btn" onClick={()=>setLoginForm({...loginForm,show:!loginForm.show})}>{loginForm.show?"Hide":"Show"}</button></div></label>
        <div className="modal-actions"><button className="primary-btn" type="submit" disabled={loggingIn}>{loggingIn?"Signing in…":"Sign in"}</button></div>
      </form>
    </div>
  </div></div>;
  if (authUser.mustChangePassword) return <PasswordChangeScreen
    accessToken={accessToken}
    onComplete={body=>{
      setAccessToken(body.accessToken);
      setAuthUser(body.user);
      setRequestNotice("Your password has been changed.");
    }}
  />;

  // map auth user to role
  const role = authUser.role;
  const isEmployee = role === "Employee";
  const isED = role === "Executive Director";
  const isDirector = role === "Director";
  const isSupervisor = isDirector;
  const assignedDepartments = authUser.departments || [];
  const requestDepartmentOptions = assignedDepartments;
  const selectedDepartmentOption = requestDepartmentOptions.find(d => d.id === form.department)
    || requestDepartmentOptions.find(d => d.name === form.department)
    || requestDepartmentOptions[0];
  const selectedDepartment = selectedDepartmentOption?.name
    || requestDepartmentOptions[0]?.name
    || "";
  const selectedRequestDepartment = requestOptions.find(department => department.id === selectedDepartmentOption?.id);
  const requestProjectOptions = selectedRequestDepartment?.projects || [];
  const visibleNav = nav.filter(([n]) => {
    if (isEmployee) return ["Overview","Payment Requests","Payment Vouchers","Timesheets","Settings"].includes(n);
    if (isSupervisor) return ["Overview","Timesheets","Approvals","Payment Vouchers","Settings"].includes(n);
    if (isED) return ["Overview","Timesheets","Approvals","Payment Vouchers","User Management","Cashbook","Settings"].includes(n);
    return n !== "User Management";
  });
  const filtered = requests.filter(r => [r.id,r.title,r.employee,r.dept,r.project,r.status].join(" ").toLowerCase().includes(query.toLowerCase()));
  const submitRequest = async e => {
    e.preventDefault();
    setRequestError("");
    setRequestActionLoading(true);
    try {
      const response = await fetch(`${API_BASE}/requests`, {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          title: form.title,
          department: selectedDepartmentOption?.id || selectedDepartment,
          project: form.project,
          amount: form.amount,
          currency: "NGN",
          purpose: form.purpose
        })
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "Unable to submit payment request");
      setRequests(current => [body.request, ...current]);
      setShowForm(false);
      setForm({title:"",department:selectedDepartmentOption?.id || "",project:"",amount:"",purpose:""});
      setPage("Payment Requests");
      setRequestNotice("Payment request submitted successfully.");
    } catch (error) {
      setRequestError(error.message || "Unable to submit payment request");
    } finally {
      setRequestActionLoading(false);
    }
  };
  const changeStatus = async (action, reason = "") => {
    if (!selected) return;
    setRequestError("");
    setRequestActionLoading(true);
    try {
      const response = await fetch(`${API_BASE}/requests/${selected.id}/${action}`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify(reason ? { reason } : {})
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "Unable to update payment request");
      setRequests(current => current.map(request => request.id === body.request.id ? body.request : request));
      setSelected(body.request);
      setDecisionReason("");
      setRequestNotice(`Payment request ${body.request.status.toLowerCase()}.`);
    } catch (error) {
      setRequestError(error.message || "Unable to update payment request");
    } finally {
      setRequestActionLoading(false);
    }
  };
  const markRequestPaid = requestId => {
    setRequests(current => current.map(request =>
      request.id === requestId ? { ...request, status: "Paid" } : request
    ));
  };
  const title = page === "Overview" ? (isEmployee ? "My workspace" : isED ? "Executive overview" : "Financial overview") : page;
  const requestsForPage = page === "Approvals" ? filtered.filter(r=>r.status==="Director review" || r.status==="ED approval") : filtered;

  return <div className="app-shell">
    <aside className={`sidebar ${mobileNav?"open":""}`}>
      <div className="brand"><img src="/leadup-logo.png" alt="LeadUp Foundation"/><div><b>LEADUP FOUNDATION</b><small>FINANCIAL MANAGEMENT</small></div><button className="mobile-close" onClick={()=>setMobileNav(false)}><X/></button></div>
      <div className="workspace-label">WORKSPACE</div>
      <nav>{visibleNav.map(([label,Icon])=><button key={label} className={`nav-item ${page===label?"active":""}`} onClick={()=>{setPage(label);setMobileNav(false)}}><Icon size={18}/><span>{label}</span>{label==="Approvals" && <em>{requests.filter(r=>r.status==="Director review" || r.status==="ED approval").length}</em>}</button>)}</nav>
      <div className="sidebar-bottom"><div className="secure"><ShieldCheck size={17}/><span><b>Protected workspace</b><small>Role-based access</small></span></div></div>
    </aside>
    <main className="main">
      <header className="topbar">
        <button className="menu-btn" onClick={()=>setMobileNav(true)}><Menu/></button>
        <div className="breadcrumb">LeadUp Foundation <span>/</span> {page}</div>
        <div className="top-actions">
          <div className="avatar">{authUser.name.split(" ").map(x=>x[0]).join("").slice(0,2)}</div>
          <div className="user-meta"><b>{authUser.name}</b><small>{role}</small></div>
          <button className="secondary-btn" onClick={logout}>Logout</button>
        </div>
      </header>
      <div className="content">
        <div className="page-heading"><div><div className="eyebrow">FINANCE PORTAL / {role.toUpperCase()}</div><h1>{title}</h1><p>{page==="Overview"?"Here is what's happening across your financial workspace.":"Manage and review LeadUp Foundation financial activities."}</p></div>
          {isEmployee && <button className="primary-btn" onClick={()=>setShowForm(true)}><Plus size={17}/> New payment request</button>}
        </div>

        {requestError && <div className="info-note" role="alert">{requestError}</div>}
        {requestNotice && <div className="info-note" role="status">{requestNotice}</div>}
        {page==="Overview" && <Dashboard role={role} requests={requests} setPage={setPage} setSelected={setSelected}/>}
        {(page==="Payment Requests" || page==="Approvals") && requestsLoading
          ? <div className="panel"><p>Loading payment requests…</p></div>
          : page==="Payment Requests"
            ? <RequestList
                requests={filtered}
                setSelected={setSelected}
                query={query}
                setQuery={setQuery}
                onNew={()=>setShowForm(true)}
                employee={isEmployee}
                filters={requestFilters}
                departments={requestOptions}
                onFilterChange={setRequestFilters}
                showFilters={showFilters}
                setShowFilters={setShowFilters}
                hasActiveFilters={!!(requestFilters.status || requestFilters.department || requestFilters.dateFrom || requestFilters.dateTo)}
              />
            : page==="Approvals" && <RequestList
                requests={requestsForPage}
                setSelected={setSelected}
                query={query}
                setQuery={setQuery}
                approvals
                filters={requestFilters}
                departments={requestOptions}
                onFilterChange={setRequestFilters}
                showFilters={showFilters}
                setShowFilters={setShowFilters}
                hasActiveFilters={!!(requestFilters.status || requestFilters.department || requestFilters.dateFrom || requestFilters.dateTo)}
              />}
        {page==="Timesheets" && <Timesheets accessToken={accessToken} role={role}/>}
        {page==="Cashbook" && isED && <Cashbook accessToken={accessToken}/>}
        {page==="Payment Vouchers" && <Vouchers requests={requests} requestsLoading={requestsLoading} requestError={requestError} accessToken={accessToken} canGenerate={isED} canConfirm={isED} onRequestPaid={markRequestPaid}/>}
        {page==="Reports" && isED && <Reports accessToken={accessToken}/>}
        {page==="Settings" && <SettingsPage accessToken={accessToken} user={authUser}/>}
        {page==="User Management" && isED && <UsersPage accessToken={accessToken} currentUserId={authUser.id}/>}
      </div>
      <footer>© 2026 LeadUp Foundation <span>Financial Management System</span></footer>
    </main>
    {mobileNav && <div className="scrim" onClick={()=>setMobileNav(false)}/>}
    {selected && <div className="modal-backdrop" onClick={()=>setSelected(null)}>
      <div className="modal" onClick={e=>e.stopPropagation()}>
        <div className="modal-head"><div><div className="eyebrow">PAYMENT REQUEST</div><h2>{selected.title}</h2></div><button className="icon-btn" onClick={()=>setSelected(null)}><X/></button></div>
        <div className="request-ref">{selected.id}</div>
        <div className="detail-grid">
          <div><small>Requested by</small><b>{selected.employee}</b></div>
          <div><small>Amount requested</small><b className="amount">{money(selected.amount)}</b></div>
          <div><small>Department</small><b>{selected.dept}</b></div>
          <div><small>Project</small><b>{selected.project || "—"}</b></div>
          <div><small>Submission date</small><b>{selected.date}</b></div>
          <div><small>Status</small><Status value={selected.status}/></div>
        </div>
        <div className="purpose-box"><small>PAYMENT JUSTIFICATION</small><p>{selected.purpose}</p></div>
        {(isDirector && selected.status==="Director review" || isED && selected.status==="ED approval") && <>
          <label>Reason for rejection or return<textarea rows="2" value={decisionReason} onChange={e=>setDecisionReason(e.target.value)} placeholder="Required when rejecting or returning"/></label>
        </>}
        <div className="modal-actions">
          <button className="secondary-btn" onClick={()=>setSelected(null)}>Close</button>
          {isDirector && selected.status==="Director review" && <>
            <button className="danger-btn" disabled={requestActionLoading || !decisionReason.trim()} onClick={()=>changeStatus("return",decisionReason)}>Return</button>
            <button className="danger-btn" disabled={requestActionLoading || !decisionReason.trim()} onClick={()=>changeStatus("reject",decisionReason)}>Reject</button>
            <button className="primary-btn" disabled={requestActionLoading} onClick={()=>changeStatus("verify")}>Verify & forward</button>
          </>}
          {isED && selected.status==="ED approval" && <>
            <button className="danger-btn" disabled={requestActionLoading || !decisionReason.trim()} onClick={()=>changeStatus("return",decisionReason)}>Return</button>
            <button className="danger-btn" disabled={requestActionLoading || !decisionReason.trim()} onClick={()=>changeStatus("reject",decisionReason)}>Reject</button>
            <button className="primary-btn" disabled={requestActionLoading} onClick={()=>changeStatus("approve")}>Approve payment</button>
          </>}
        </div>
      </div>
    </div>}
    {showForm && <div className="modal-backdrop" onClick={()=>setShowForm(false)}>
      <form className="modal form-modal" onSubmit={submitRequest} onClick={e=>e.stopPropagation()}>
        <div className="modal-head"><div><div className="eyebrow">EMPLOYEE WORKSPACE</div><h2>New payment request</h2></div><button type="button" className="icon-btn" onClick={()=>setShowForm(false)}><X/></button></div>
        <p className="muted">Provide the details and justification for this payment.</p>
        <label>Request title<input required maxLength="200" value={form.title} onChange={e=>setForm({...form,title:e.target.value})} placeholder="e.g. Field activity logistics"/></label>
        <div className="form-row">
          <label>Department<select required value={selectedDepartmentOption?.id || ""} onChange={e=>setForm({...form,department:e.target.value,project:""})}>
            {requestDepartmentOptions.length ? requestDepartmentOptions.map(d=><option key={d.id} value={d.id}>{d.name}</option>) : <option value="" disabled>No assigned departments</option>}
          </select></label>
          <label>Assigned project<select required value={form.project} onChange={e=>setForm({...form,project:e.target.value})}>
            <option value="" disabled>{requestOptionsLoading?"Loading assigned projects…":requestProjectOptions.length?"Select an assigned project":"No projects assigned to this department"}</option>
            {requestProjectOptions.map(project=><option key={project.id} value={project.id}>{project.name} ({project.code})</option>)}
          </select></label>
        </div>
        <label>Amount (NGN)<input required inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" value={form.amount} onChange={e=>setForm({...form,amount:e.target.value})} placeholder="0.00"/></label>
        <label>Purpose and justification<textarea required maxLength="5000" rows="3" value={form.purpose} onChange={e=>setForm({...form,purpose:e.target.value})} placeholder="Explain why this payment is required..."/></label>
        {!requestDepartmentOptions.length && <div className="info-note">An assigned department is required before submitting a request.</div>}
        {!requestOptionsLoading&&requestDepartmentOptions.length>0&&!requestProjectOptions.length&&<div className="info-note">An existing project assigned to this department is required before submitting a payment request.</div>}
        <div className="modal-actions">
          <button type="button" className="secondary-btn" onClick={()=>setShowForm(false)}>Cancel</button>
          <button className="primary-btn" type="submit" disabled={requestActionLoading || requestOptionsLoading || !requestDepartmentOptions.length || !requestProjectOptions.length}>{requestActionLoading?"Submitting…":"Submit request"} <ArrowUpRight size={16}/></button>
        </div>
      </form>
    </div>}
  </div>;
}
function Dashboard({role,requests,setPage,setSelected}) {
  const employee=role==="Employee", ed=role==="Executive Director";
  const pending=requests.filter(r=>r.status==="Director review" || r.status==="ED approval").length;
  const cards=employee
    ? [["My requests",requests.length,ClipboardList,"blue"],["Awaiting review",pending,Clock3,"amber"],["Completed",requests.filter(r=>r.status==="Paid"||r.status==="Approved").length,CheckCircle2,"green"],["Returned",requests.filter(r=>r.status==="Returned").length,ArrowUpRight,"red"]]
    : [["Requests",requests.length,ClipboardList,"blue"],["Awaiting review",pending,Clock3,"amber"],["Approved",requests.filter(r=>r.status==="Approved").length,CheckCircle2,"green"],["Paid",requests.filter(r=>r.status==="Paid").length,Wallet,"purple"]];
  const stages=[
    ["Director review",requests.filter(r=>r.status==="Director review").length],
    ["ED approval",requests.filter(r=>r.status==="ED approval").length],
    ["Approved",requests.filter(r=>r.status==="Approved").length],
    ["Paid",requests.filter(r=>r.status==="Paid").length]
  ];
  return <><div className="metric-grid">{cards.map(([l,v,I,t])=><Metric key={l} label={l} value={v} sub={employee?"Your saved requests":"Live payment request records"} icon={I} tone={t}/>)}</div>
    <div className="panel breakdown"><div className="panel-title"><div><h3>Payment request workflow</h3><p>Current totals from saved requests</p></div></div>{stages.map(([label,count])=><div className="allocation" key={label}><div><span>{label}</span><b>{count}</b></div><div className="track"><i style={{width:`${requests.length ? Math.round(count/requests.length*100) : 0}%`}}/></div></div>)}</div>
    <div className="panel"><div className="panel-title"><div><h3>{employee?"My recent requests":ed?"Requests requiring attention":"Recent payment requests"}</h3><p>Latest activity from live payment requests</p></div><button className="text-btn" onClick={()=>setPage(employee?"Payment Requests":ed?"Approvals":"Approvals")}>View all <ArrowUpRight size={15}/></button></div><div className="table-wrap"><table><thead><tr><th>REFERENCE</th><th>DESCRIPTION</th><th>REQUESTED BY</th><th>AMOUNT</th><th>STATUS</th><th></th></tr></thead><tbody>{requests.slice(0,4).map(r=><tr key={r.id}><td className="ref">{r.id}</td><td><b>{r.title}</b><small>{r.project}</small></td><td>{r.employee}</td><td className="amount">{money(r.amount)}</td><td><Status value={r.status}/></td><td><button className="row-action" onClick={()=>setSelected(r)}><Eye size={17}/></button></td></tr>)}</tbody></table>{!requests.length&&<div className="empty">No payment requests yet.</div>}</div></div>
  </>;
}
function FilterModal({filters,departments,onChange,onClose}) {
  return <div className="modal-backdrop" onClick={onClose}><div className="modal form-modal" onClick={e=>e.stopPropagation()} style={{maxWidth:420}}><div className="modal-head"><div><div className="eyebrow">FILTER REQUESTS</div><h2>Filter payment requests</h2></div><button type="button" className="icon-btn" onClick={onClose}><X/></button></div><div className="form-row"><label>Status<select value={filters.status} onChange={e=>onChange({...filters,status:e.target.value})}><option value="">All statuses</option><option value="Finance review">Finance review</option><option value="Director review">Director review</option><option value="ED approval">ED approval</option><option value="Approved">Approved</option><option value="Rejected">Rejected</option><option value="Returned">Returned</option><option value="Paid">Paid</option></select></label></div><div className="form-row"><label>Department<select value={filters.department} onChange={e=>onChange({...filters,department:e.target.value})}><option value="">All departments</option>{departments.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></label></div><div className="form-row"><label>From date<input type="date" value={filters.dateFrom} onChange={e=>onChange({...filters,dateFrom:e.target.value})}/></label><label>To date<input type="date" value={filters.dateTo} onChange={e=>onChange({...filters,dateTo:e.target.value})}/></label></div><div className="modal-actions"><button type="button" className="secondary-btn" onClick={()=>onChange({status:"",department:"",dateFrom:"",dateTo:""})}>Clear all</button><button className="primary-btn" onClick={onClose}>Apply</button></div></div></div>;
}
function RequestList({requests,setSelected,query,setQuery,approvals,employee,onNew,filters,departments,onFilterChange,showFilters,setShowFilters,hasActiveFilters}) {
  const handleFilterClick = () => setShowFilters(true);
  return <div className="panel"><div className="list-toolbar"><div className="searchbox"><Search size={17}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search requests, references, departments..."/></div><button className={`filter-btn ${hasActiveFilters?"active":""}`} onClick={handleFilterClick}><Filter size={16}/> Filters</button>{employee&&<button className="primary-btn" onClick={onNew}><Plus size={16}/> New request</button>}</div>{showFilters && <FilterModal filters={filters} departments={departments} onChange={onFilterChange} onClose={()=>setShowFilters(false)} />}<div className="table-wrap"><table><thead><tr><th>REQUEST REFERENCE</th><th>DESCRIPTION</th><th>EMPLOYEE</th><th>DEPARTMENT</th><th>AMOUNT</th><th>STATUS</th><th></th></tr></thead><tbody>{requests.map(r=><tr key={r.id}><td className="ref">{r.id}</td><td><b>{r.title}</b><small>{r.project}</small></td><td>{r.employee}</td><td>{r.dept}</td><td className="amount">{money(r.amount)}</td><td><Status value={r.status}/></td><td><button className="row-action" onClick={()=>setSelected(r)}><Eye size={17}/></button></td></tr>)}</tbody></table>{!requests.length&&<div className="empty">No matching requests found.</div>}</div></div>
}
function Cashbook({accessToken}) {
 const [cashbook,setCashbook]=useState(null);
 const [loading,setLoading]=useState(true);
 const [error,setError]=useState("");
 useEffect(()=>{
  const controller=new AbortController();
  (async()=>{
   setLoading(true);setError("");
   try {
    const response=await fetch(`${API_BASE}/cashbook`,{headers:{Authorization:`Bearer ${accessToken}`},signal:controller.signal});
    const body=await response.json().catch(()=>({}));
    if(!response.ok) throw new Error(body.error||"Unable to load the cashbook");
    setCashbook(body);
   } catch(loadError) {
    if(loadError.name!=="AbortError") setError(loadError.message||"Unable to load the cashbook");
   } finally {
    if(!controller.signal.aborted) setLoading(false);
   }
  })();
  return ()=>controller.abort();
 },[accessToken]);
 if(loading) return <div className="panel"><p role="status">Loading cashbook…</p></div>;
 if(error) return <div className="panel"><div className="info-note" role="alert">{error}</div></div>;
 const totals=cashbook?.totals||{openingBalance:"0.00",totalReceived:"0.00",totalPaid:"0.00",closingBalance:"0.00"};
 return <><div className="info-note">Opening balances and payment confirmations are included. In-app receipt entry is not yet available.</div><div className="metric-grid"><Metric label="Opening balance" value={money(totals.openingBalance)} sub="Across recorded funds" icon={Landmark}/><Metric label="Total received" value={money(totals.totalReceived)} sub="Recorded receipts" icon={ArrowDownLeft} tone="green"/><Metric label="Total paid" value={money(totals.totalPaid)} sub="Recorded payments" icon={ArrowUpRight} tone="amber"/><Metric label="Closing balance" value={money(totals.closingBalance)} sub="Current ledger balance" icon={Wallet}/></div><div className="panel"><div className="panel-title"><div><h3>Cashbook transactions</h3><p>Transactions persisted in the finance database.</p></div></div><div className="table-wrap"><table><thead><tr><th>DATE</th><th>REFERENCE</th><th>DESCRIPTION</th><th>FUND</th><th>TYPE</th><th>AMOUNT</th></tr></thead><tbody>{(cashbook?.transactions||[]).map(transaction=><tr key={transaction.id}><td>{transaction.date}</td><td className="ref">{transaction.reference}</td><td><b>{transaction.description}</b><small>{transaction.department} · {transaction.method}{transaction.externalRef?` · ${transaction.externalRef}`:""}</small></td><td>{transaction.fund.name}</td><td>{transaction.type}</td><td className="amount">{money(transaction.amount)}</td></tr>)}</tbody></table>{!cashbook?.transactions?.length&&<div className="empty">No cashbook transactions have been recorded.</div>}</div></div></>
}
function Vouchers({requests,requestsLoading,requestError,accessToken,canGenerate,canConfirm,onRequestPaid}) {
 const [vouchers,setVouchers]=useState([]);
 const [loading,setLoading]=useState(true);
 const [error,setError]=useState("");
 const [notice,setNotice]=useState("");
 const [generatingRequestId,setGeneratingRequestId]=useState("");
 const [paymentConfirmationEnabled,setPaymentConfirmationEnabled]=useState(false);
 const [paymentVoucher,setPaymentVoucher]=useState(null);
 const [paymentForm,setPaymentForm]=useState({paymentDate:new Date().toISOString().slice(0,10),paymentMethod:"",paymentRef:""});
 const [paymentLoading,setPaymentLoading]=useState(false);

 const refreshVouchers=async()=>{
  const response=await fetch(`${API_BASE}/vouchers`,{headers:{Authorization:`Bearer ${accessToken}`}});
  const body=await response.json().catch(()=>({}));
  if(!response.ok) throw new Error(body.error||"Unable to load payment vouchers");
  setVouchers(body.vouchers);
  setPaymentConfirmationEnabled(body.paymentConfirmationEnabled===true);
 };

 useEffect(()=>{
  const controller=new AbortController();
  (async()=>{
   setLoading(true);setError("");
   try {
    const response=await fetch(`${API_BASE}/vouchers`,{headers:{Authorization:`Bearer ${accessToken}`},signal:controller.signal});
    const body=await response.json().catch(()=>({}));
    if(!response.ok) throw new Error(body.error||"Unable to load payment vouchers");
    setVouchers(body.vouchers);
    setPaymentConfirmationEnabled(body.paymentConfirmationEnabled===true);
   } catch(loadError) {
    if(loadError.name!=="AbortError") setError(loadError.message||"Unable to load payment vouchers");
   } finally {
    if(!controller.signal.aborted) setLoading(false);
   }
  })();
  return ()=>controller.abort();
 },[accessToken]);

 const voucherRequestIds=new Set(vouchers.map(voucher=>voucher.requestId));
 const eligibleRequests=requests.filter(request=>request.status==="Approved"&&!voucherRequestIds.has(request.id));
 const generateVoucher=async request=>{
  setGeneratingRequestId(request.id);setError("");setNotice("");
  try {
   const response=await fetch(`${API_BASE}/vouchers`,{
    method:"POST",
    headers:{Authorization:`Bearer ${accessToken}`,"Content-Type":"application/json"},
    body:JSON.stringify({requestId:request.id})
   });
   const body=await response.json().catch(()=>({}));
   if(!response.ok) throw new Error(body.error||"Unable to generate payment voucher");
   setNotice(`Voucher ${body.voucher.id} generated successfully.`);
   await refreshVouchers();
  } catch(generateError) {
   setError(generateError.message||"Unable to generate payment voucher");
  } finally {
   setGeneratingRequestId("");
  }
 };
 const confirmPayment=async event=>{
  event.preventDefault();
  if(!paymentVoucher) return;
  setPaymentLoading(true);setError("");setNotice("");
  try {
   const response=await fetch(`${API_BASE}/vouchers/${encodeURIComponent(paymentVoucher.id)}/payment`,{
    method:"POST",
    headers:{Authorization:`Bearer ${accessToken}`,"Content-Type":"application/json"},
    body:JSON.stringify(paymentForm)
   });
   const body=await response.json().catch(()=>({}));
   if(!response.ok) throw new Error(body.error||"Unable to record payment confirmation");
   setNotice(`Payment for voucher ${body.voucher.id} was recorded.`);
   onRequestPaid(body.voucher.requestId);
   setPaymentVoucher(null);
   await refreshVouchers();
  } catch(paymentError) {
   setError(paymentError.message||"Unable to record payment confirmation");
  } finally {
   setPaymentLoading(false);
  }
 };

 return <>
  <div className="panel">
   <div className="panel-title"><div><h3>Payment voucher register</h3><p>Vouchers generated from finally approved payment requests.</p></div></div>
   {loading?<div className="empty" role="status">Loading payment vouchers…</div>:error?<div className="info-note" role="alert">{error}</div>:!vouchers.length?<div className="empty">No payment vouchers found.</div>:<div className="voucher-grid">{vouchers.map(voucher=><div className="voucher-card" key={voucher.id}><div className="voucher-icon"><ReceiptText/></div><div><b>{voucher.request.title}</b><small>{voucher.id} · {voucher.payee} · {voucher.createdDate}</small><strong>{money(voucher.approvedAmount)}</strong><small>{voucher.department} · {voucher.project||"No project"}</small></div><Status value={voucher.paymentStatus}/>{canConfirm&&paymentConfirmationEnabled&&voucher.paymentStatus==="Pending"&&<button className="primary-btn" onClick={()=>setPaymentVoucher(voucher)}>Record payment</button>}</div>)}</div>}
   {paymentConfirmationEnabled&&<div className="info-note">Payment confirmation records an external payment; it does not initiate a bank transfer.</div>}
   {notice&&<div className="info-note" role="status">{notice}</div>}
   {canConfirm&&!paymentConfirmationEnabled&&!loading&&<div className="info-note">Payment confirmation is disabled until management approves its activation.</div>}
  </div>
  {canGenerate&&<div className="panel">
   <div className="panel-title"><div><h3>Approved requests</h3><p>Generate vouchers for requests finally approved by the Executive Director.</p></div></div>
   {requestsLoading?<div className="empty" role="status">Loading approved requests…</div>:requestError?<div className="info-note" role="alert">{requestError}</div>:!eligibleRequests.length?<div className="empty">No approved requests are available for voucher generation.</div>:<div className="voucher-grid">{eligibleRequests.map(request=><div className="voucher-card" key={request.id}><div className="voucher-icon"><ReceiptText/></div><div><b>{request.title}</b><small>{request.id} · {request.department} · {request.project||"No linked project"}</small><strong>{money(request.amount)}</strong>{!request.project&&<small>A project-linked fund is required.</small>}</div><button className="primary-btn" disabled={loading||generatingRequestId!==""||!request.project} onClick={()=>generateVoucher(request)}>{generatingRequestId===request.id?"Generating…":"Generate voucher"}</button></div>)}</div>}
  </div>}
  {paymentVoucher&&<div className="modal-backdrop" onClick={()=>!paymentLoading&&setPaymentVoucher(null)}><form className="modal form-modal" onSubmit={confirmPayment} onClick={event=>event.stopPropagation()}>
   <div className="modal-head"><div><div className="eyebrow">PAYMENT CONFIRMATION</div><h2>{paymentVoucher.id}</h2></div><button type="button" className="icon-btn" disabled={paymentLoading} onClick={()=>setPaymentVoucher(null)}><X/></button></div>
   <p className="muted">Record the completed external payment of {money(paymentVoucher.approvedAmount)}. This will update the request and cashbook.</p>
   <label>Payment date<input required type="date" value={paymentForm.paymentDate} onChange={event=>setPaymentForm({...paymentForm,paymentDate:event.target.value})}/></label>
   <label>Payment method<input required maxLength={100} value={paymentForm.paymentMethod} onChange={event=>setPaymentForm({...paymentForm,paymentMethod:event.target.value})} placeholder="e.g. Bank transfer"/></label>
   <label>External payment reference<input required maxLength={200} value={paymentForm.paymentRef} onChange={event=>setPaymentForm({...paymentForm,paymentRef:event.target.value})}/></label>
   {error&&<div className="info-note" role="alert">{error}</div>}
   <div className="modal-actions"><button type="button" className="secondary-btn" disabled={paymentLoading} onClick={()=>setPaymentVoucher(null)}>Cancel</button><button className="primary-btn" disabled={paymentLoading}>{paymentLoading?"Recording…":"Record payment"}</button></div>
  </form></div>}
 </>;
}
function Projects() {
 const data=[["General Operations","ORG-GEN","Administration","₦4,000,000","₦1,250,000"],["Community Health Outreach","PRJ-001","Programmes","₦6,500,000","₦2,150,000"],["Youth Skills Initiative","PRJ-002","Programmes","₦5,000,000","₦1,100,000"],["Child Protection Programme","PRJ-003","Programmes","₦3,800,000","₦620,000"]];
 return <div className="panel"><div className="panel-title"><div><h3>Departments & projects</h3><p>Organize spending by department and funding purpose.</p></div><button className="primary-btn"><Plus size={16}/> Add project</button></div><div className="table-wrap"><table><thead><tr><th>PROJECT / FUND</th><th>CODE</th><th>LEAD DEPARTMENT</th><th>APPROVED BUDGET</th><th>RECORDED SPEND</th></tr></thead><tbody>{data.map((r,i)=><tr key={i}>{r.map((v,j)=><td key={j}>{j===0?<b>{v}</b>:v}</td>)}</tr>)}</tbody></table></div></div>
}
function Reports({accessToken}) {
  const [activeReport, setActiveReport] = useState(null);
  const [reportData, setReportData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [filters, setFilters] = useState({ dateFrom: "", dateTo: "", department: "", fundId: "" });
  const [departments, setDepartments] = useState([]);
  const [funds, setFunds] = useState([]);

  useEffect(() => {
    if (!accessToken) return;
    const controller = new AbortController();
    (async () => {
      try {
        const headers = { Authorization: `Bearer ${accessToken}` };
        const [deptsRes, fundsRes] = await Promise.all([
          fetch(`${API_BASE}/timesheets/options`, { headers, signal: controller.signal }),
          fetch(`${API_BASE}/cashbook`, { headers, signal: controller.signal })
        ]);
        const [deptsBody, fundsBody] = await Promise.all([
          deptsRes.json().catch(() => ({})),
          fundsRes.json().catch(() => ({}))
        ]);
        if (deptsRes.ok) setDepartments(deptsBody.departments || []);
        if (fundsRes.ok) setFunds(fundsBody.funds || []);
      } catch {}
    })();
    return () => controller.abort();
  }, [accessToken]);

  const fetchReport = useCallback(async (endpoint, params = {}) => {
    if (!accessToken) return;
    setLoading(true);
    setError("");
    const controller = new AbortController();
    try {
      const searchParams = new URLSearchParams();
      Object.entries({ ...filters, ...params }).forEach(([k, v]) => { if (v) searchParams.set(k, v); });
      const response = await fetch(`${API_BASE}/reports/${endpoint}?${searchParams.toString()}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: controller.signal
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "Failed to load report");
      setReportData(body);
    } catch (err) {
      if (err.name !== "AbortError") setError(err.message || "Failed to load report");
      setReportData(null);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [accessToken, filters]);

  const handleOpenReport = (reportType) => {
    setActiveReport(reportType);
    const endpoints = {
      "Monthly cashbook": "cashbook",
      "Income & expenditure": "income-expenditure",
      "Department spending": "department-spending",
      "Project financial report": "project-financial",
      "Payment voucher register": "voucher-register",
      "Approval activity": "approval-activity"
    };
    fetchReport(endpoints[reportType]);
  };

  const handleCloseReport = () => {
    setActiveReport(null);
    setReportData(null);
    setError("");
  };

  const handlePrint = () => window.print();

  const handleExportCSV = () => {
    if (!reportData?.data) return;
    let csv = "";
    const report = activeReport;

    if (report === "Monthly cashbook") {
      csv = "Month,Fund,Opening Balance,Income,Expenditure,Closing Balance,Date,Reference,Type,Description,Amount,Method,External Ref\n";
      reportData.data.forEach(month => {
        month.funds.forEach(fund => {
          if (fund.transactions.length === 0) {
            csv += `"${month.month}","${fund.fundName}","${fund.openingBalance}","${fund.income}","${fund.expenditure}","${fund.closingBalance}",,,,\n`;
          } else {
            fund.transactions.forEach(tx => {
              csv += `"${month.month}","${fund.fundName}","${fund.openingBalance}","${fund.income}","${fund.expenditure}","${fund.closingBalance}","${tx.date}","${tx.reference}","${tx.type}","${tx.description.replace(/"/g, '""')}","${tx.amount}","${tx.method || ""}","${tx.externalRef || ""}"\n`;
            });
          }
        });
        csv += `"${month.month}",TOTAL,"${month.totals.openingBalance}","${month.totals.income}","${month.totals.expenditure}","${month.totals.closingBalance}",,,,\n`;
      });
    } else if (report === "Income & expenditure") {
      csv = "Fund,Opening Balance,Income,Expenditure,Net,Closing Balance,Date,Reference,Type,Description,Amount,Method,External Ref\n";
      reportData.data.byFund.forEach(fund => {
        if (fund.transactions.length === 0) {
          csv += `"${fund.fundName}","${fund.openingBalance}","${fund.income}","${fund.expenditure}","${fund.net}","${fund.closingBalance}",,,,\n`;
        } else {
          fund.transactions.forEach(tx => {
            csv += `"${fund.fundName}","${fund.openingBalance}","${fund.income}","${fund.expenditure}","${fund.net}","${fund.closingBalance}","${tx.date}","${tx.reference}","${tx.type}","${tx.description.replace(/"/g, '""')}","${tx.amount}","${tx.method || ""}","${tx.externalRef || ""}"\n`;
          });
        }
      });
      csv += `TOTAL,,,"${reportData.data.totals.income}","${reportData.data.totals.expenditure}","${reportData.data.totals.net}",,,,,,\n`;
    } else if (report === "Department spending") {
      csv = "Department,Total,Date,Reference,Fund,Description,Amount,Method,External Ref,Voucher ID\n";
      reportData.data.byDepartment.forEach(dept => {
        if (dept.transactions.length === 0) {
          csv += `"${dept.department}","${dept.total}",,,,\n`;
        } else {
          dept.transactions.forEach(tx => {
            csv += `"${dept.department}","${dept.total}","${tx.date}","${tx.reference}","${tx.fund}","${tx.description.replace(/"/g, '""')}","${tx.amount}","${tx.method || ""}","${tx.externalRef || ""}","${tx.voucherId || ""}"\n`;
          });
        }
      });
      csv += `GRAND TOTAL,"${reportData.data.grandTotal}",,,,,,\n`;
    } else if (report === "Project financial report") {
      csv = "Project,Approved Amount,Vouchered Amount,Paid Amount,Outstanding,Type,ID/Ref,Title/Payee,Department,Amount,Status/Date\n";
      reportData.data.forEach(proj => {
        proj.requests.forEach(r => csv += `"${proj.project}","${proj.approvedAmount}","${proj.voucheredAmount}","${proj.paidAmount}","${proj.outstanding}","Request","${r.id}","${r.title}","${r.department}","${r.amount}","${r.status} (${r.date})"\n`);
        proj.vouchers.forEach(v => csv += `"${proj.project}","${proj.approvedAmount}","${proj.voucheredAmount}","${proj.paidAmount}","${proj.outstanding}","Voucher","${v.id}","${v.payee}","${v.department}","${v.approvedAmount}","${v.paymentStatus} (${v.paymentDate || "Pending"})"\n`);
        proj.payments.forEach(p => csv += `"${proj.project}","${proj.approvedAmount}","${proj.voucheredAmount}","${proj.paidAmount}","${proj.outstanding}","Payment","${p.voucherId}","${p.description}","","${p.amount}","${p.date} (${p.method})"\n`);
        if (!proj.requests.length && !proj.vouchers.length && !proj.payments.length) {
          csv += `"${proj.project}","${proj.approvedAmount}","${proj.voucheredAmount}","${proj.paidAmount}","${proj.outstanding}",,,,\n`;
        }
      });
    } else if (report === "Payment voucher register") {
      csv = "Voucher Number,Request ID,Request Title,Payee,Description,Department,Fund,Project,Approved Amount,Approval Status,Payment Status,Payment Date,Payment Method,Payment Ref,Created Date\n";
      reportData.data.forEach(v => {
        csv += `"${v.voucherNumber}","${v.requestId}","${v.requestTitle.replace(/"/g, '""')}","${v.payee}","${v.description.replace(/"/g, '""')}","${v.department}","${v.fund}","${v.project}","${v.approvedAmount}","${v.approvalStatus}","${v.paymentStatus}","${v.paymentDate || ""}","${v.paymentMethod || ""}","${v.paymentRef || ""}","${v.createdDate}"\n`;
      });
    } else if (report === "Approval activity") {
      csv = "ID,Action,Record Type,Record ID,Actor,Actor Email,Actor Role,Timestamp,Reason,Previous Value,New Value\n";
      reportData.data.forEach(log => {
        csv += `"${log.id}","${log.action}","${log.recordType}","${log.recordId}","${log.actor}","${log.actorEmail}","${log.actorRole}","${log.timestamp}","${log.reason || ""}","${log.previousValue || ""}","${log.newValue || ""}"\n`;
      });
    }

    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `${report.toLowerCase().replace(/ /g, "-")}-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  const fmt = (n) => "₦" + Number(n).toLocaleString("en-NG");

  const reportConfigs = {
    "Monthly cashbook": { icon: BarChart2, desc: "Receipts, payments and closing balances by month and fund" },
    "Income & expenditure": { icon: TrendingUp, desc: "Total income and expenditure for selected period by fund" },
    "Department spending": { icon: Building2, desc: "Approved and paid expenditure grouped by department" },
    "Project financial report": { icon: FolderKanban, desc: "Approved requests, vouchers and payments by project" },
    "Payment voucher register": { icon: ReceiptText, desc: "List of vouchers with status and dates" },
    "Approval activity": { icon: CheckCircle2, desc: "Approval actions from audit records" }
  };

  if (activeReport) {
    const config = reportConfigs[activeReport];
    const Icon = config.icon;
    return (
      <div className="panel" style={{ animation: "fadeIn 0.2s" }}>
        <div className="panel-title" style={{ flexWrap: "wrap", gap: 12 }}>
          <div>
            <h3><Icon size={19} style={{ marginRight: 8, verticalAlign: "middle" }} />{activeReport}</h3>
            <p>{config.desc}</p>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <div className="form-row" style={{ gridTemplateColumns: "auto auto auto auto", gap: 8 }}>
              <label style={{ margin: 0 }}><small>From</small><input type="date" value={filters.dateFrom} onChange={e => setFilters({ ...filters, dateFrom: e.target.value })} /></label>
              <label style={{ margin: 0 }}><small>To</small><input type="date" value={filters.dateTo} onChange={e => setFilters({ ...filters, dateTo: e.target.value })} /></label>
              <label style={{ margin: 0 }}><small>Department</small><select value={filters.department} onChange={e => setFilters({ ...filters, department: e.target.value })}>
                <option value="">All</option>
                {departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select></label>
              <label style={{ margin: 0 }}><small>Fund</small><select value={filters.fundId} onChange={e => setFilters({ ...filters, fundId: e.target.value })}>
                <option value="">All</option>
                {funds.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select></label>
            </div>
            <button className="secondary-btn" onClick={() => fetchReport({})}>Apply</button>
            <button className="secondary-btn" onClick={() => setFilters({ dateFrom: "", dateTo: "", department: "", fundId: "" })}>Clear</button>
            <button className="secondary-btn" onClick={handlePrint}><Printer size={15} /> Print</button>
            <button className="primary-btn" onClick={handleExportCSV}><DownloadIcon size={15} /> Export CSV</button>
            <button className="secondary-btn" onClick={handleCloseReport}><ChevronLeft size={15} /> Back</button>
          </div>
        </div>

        {error && <div className="info-note" style={{ color: "#C65D56" }} role="alert">{error}</div>}
        {loading ? <div className="panel" style={{ textAlign: "center", padding: 40 }}><p>Loading report…</p></div> :
          activeReport === "Monthly cashbook" && reportData ? (
            <>
              {reportData.data.length === 0 ? <div className="empty">No cashbook transactions found for the selected period.</div> : (
                reportData.data.map(month => (
                  <div key={month.month} className="panel" style={{ marginBottom: 20 }}>
                    <div className="panel-title"><div><h3>{month.month}</h3></div><div className="metric" style={{ minHeight: "auto", padding: "8px 12px" }}><div className="metric-label">Month Total</div><div className="metric-value">{fmt(month.totals.income)} / {fmt(month.totals.expenditure)}</div><div className="metric-sub">Income / Expenditure</div></div></div>
                    <div className="table-wrap"><table><thead><tr><th>FUND</th><th>OPENING</th><th>INCOME</th><th>EXPENDITURE</th><th>CLOSING</th></tr></thead><tbody>
                      {month.funds.map(fund => <tr key={fund.fundId}><td><b>{fund.fundName}</b></td><td>{fmt(fund.openingBalance)}</td><td className="amount" style={{ color: "#168366" }}>{fmt(fund.income)}</td><td className="amount" style={{ color: "#C65D56" }}>{fmt(fund.expenditure)}</td><td className="amount"><b>{fmt(fund.closingBalance)}</b></td></tr>)}
                    </tbody></table></div>
                    {month.funds.some(f => f.transactions.length) && (
                      <div className="table-wrap" style={{ marginTop: 12 }}>
                        <table><thead><tr><th>FUND</th><th>DATE</th><th>REFERENCE</th><th>TYPE</th><th>DESCRIPTION</th><th>AMOUNT</th><th>METHOD</th><th>EXT. REF</th></tr></thead><tbody>
                          {month.funds.flatMap(fund => fund.transactions.map(tx => <tr key={tx.reference + fund.fundId}><td>{fund.fundName}</td><td>{tx.date}</td><td className="ref">{tx.reference}</td><td>{tx.type}</td><td>{tx.description}</td><td className="amount" style={{ color: tx.type === "Receipt" ? "#168366" : "#C65D56" }}>{fmt(tx.amount)}</td><td>{tx.method || "—"}</td><td>{tx.externalRef || "—"}</td></tr>))}
                        </tbody></table>
                      </div>
                    )}
                  </div>
                ))
              )}
            </>
          ) :
          activeReport === "Income & expenditure" && reportData ? (
            <>
              {reportData.data.byFund.length === 0 ? <div className="empty">No transactions found for the selected period.</div> : (
                <>
                  <div className="metric-grid" style={{ marginBottom: 20 }}>
                    <Metric label="Total Income" value={fmt(reportData.data.totals.income)} sub="All funds" icon={ArrowDownLeft} tone="green" />
                    <Metric label="Total Expenditure" value={fmt(reportData.data.totals.expenditure)} sub="All funds" icon={ArrowUpRight} tone="amber" />
                    <Metric label="Net Position" value={fmt(reportData.data.totals.net)} sub="Income minus expenditure" icon={TrendingUp} tone={Number(reportData.data.totals.net) >= 0 ? "green" : "red"} />
                  </div>
                  <div className="table-wrap"><table><thead><tr><th>FUND</th><th>OPENING BALANCE</th><th>INCOME</th><th>EXPENDITURE</th><th>NET</th><th>CLOSING BALANCE</th></tr></thead><tbody>
                    {reportData.data.byFund.map(fund => <tr key={fund.fundId}><td><b>{fund.fundName}</b></td><td>{fmt(fund.openingBalance)}</td><td className="amount" style={{ color: "#168366" }}>{fmt(fund.income)}</td><td className="amount" style={{ color: "#C65D56" }}>{fmt(fund.expenditure)}</td><td className="amount" style={{ color: Number(fund.net) >= 0 ? "#168366" : "#C65D56" }}>{fmt(fund.net)}</td><td className="amount"><b>{fmt(fund.closingBalance)}</b></td></tr>)}
                  </tbody></table></div>
                  {reportData.data.byFund.some(f => f.transactions.length) && (
                    <div className="table-wrap" style={{ marginTop: 20 }}>
                      <div className="panel-title"><h3>Transaction Details</h3></div>
                      <table><thead><tr><th>FUND</th><th>DATE</th><th>REFERENCE</th><th>TYPE</th><th>DESCRIPTION</th><th>AMOUNT</th><th>METHOD</th><th>EXT. REF</th></tr></thead><tbody>
                        {reportData.data.byFund.flatMap(fund => fund.transactions.map(tx => <tr key={tx.reference + fund.fundId}><td>{fund.fundName}</td><td>{tx.date}</td><td className="ref">{tx.reference}</td><td>{tx.type}</td><td>{tx.description}</td><td className="amount" style={{ color: tx.type === "Receipt" ? "#168366" : "#C65D56" }}>{fmt(tx.amount)}</td><td>{tx.method || "—"}</td><td>{tx.externalRef || "—"}</td></tr>))}
                      </tbody></table>
                    </div>
                  )}
                </>
              )}
            </>
          ) :
          activeReport === "Department spending" && reportData ? (
            <>
              {reportData.data.byDepartment.length === 0 ? <div className="empty">No payment transactions found for the selected period.</div> : (
                <>
                  <Metric label="Grand Total Expenditure" value={fmt(reportData.data.grandTotal)} sub="All departments" icon={ArrowUpRight} tone="amber" />
                  <div className="table-wrap" style={{ marginTop: 12 }}><table><thead><tr><th>DEPARTMENT</th><th>TOTAL EXPENDITURE</th></tr></thead><tbody>
                    {reportData.data.byDepartment.map(dept => <tr key={dept.department}><td><b>{dept.department}</b></td><td className="amount" style={{ color: "#C65D56" }}>{fmt(dept.total)}</td></tr>)}
                    <tr style={{ fontWeight: 700, background: "#F7F9FB" }}><td>GRAND TOTAL</td><td className="amount">{fmt(reportData.data.grandTotal)}</td></tr>
                  </tbody></table></div>
                  <div className="table-wrap" style={{ marginTop: 20 }}>
                    <div className="panel-title"><h3>Transaction Details</h3></div>
                    <table><thead><tr><th>DEPARTMENT</th><th>DATE</th><th>REFERENCE</th><th>FUND</th><th>DESCRIPTION</th><th>AMOUNT</th><th>METHOD</th><th>EXT. REF</th><th>VOUCHER</th></tr></thead><tbody>
                      {reportData.data.byDepartment.flatMap(dept => dept.transactions.map(tx => <tr key={tx.reference + dept.department}><td>{dept.department}</td><td>{tx.date}</td><td className="ref">{tx.reference}</td><td>{tx.fund}</td><td>{tx.description}</td><td className="amount" style={{ color: "#C65D56" }}>{fmt(tx.amount)}</td><td>{tx.method || "—"}</td><td>{tx.externalRef || "—"}</td><td>{tx.voucherId || "—"}</td></tr>))}
                    </tbody></table>
                  </div>
                </>
              )}
            </>
          ) :
          activeReport === "Project financial report" && reportData ? (
            <>
              {reportData.data.length === 0 ? <div className="empty">No financial activity found for the selected period.</div> : (
                reportData.data.map(proj => (
                  <div key={proj.project} className="panel" style={{ marginBottom: 20 }}>
                    <div className="panel-title"><div><h3>{proj.project}</h3></div>
                      <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
                        <div className="metric" style={{ minHeight: "auto", padding: "8px 12px" }}><div className="metric-label">Approved</div><div className="metric-value">{fmt(proj.approvedAmount)}</div></div>
                        <div className="metric" style={{ minHeight: "auto", padding: "8px 12px" }}><div className="metric-label">Vouchered</div><div className="metric-value">{fmt(proj.voucheredAmount)}</div></div>
                        <div className="metric" style={{ minHeight: "auto", padding: "8px 12px" }}><div className="metric-label">Paid</div><div className="metric-value">{fmt(proj.paidAmount)}</div></div>
                        <div className="metric" style={{ minHeight: "auto", padding: "8px 12px" }}><div className="metric-label">Outstanding</div><div className="metric-value" style={{ color: Number(proj.outstanding) > 0 ? "#C65D56" : "#168366" }}>{fmt(proj.outstanding)}</div></div>
                      </div>
                    </div>
                    {proj.requests.length && (
                      <div className="table-wrap"><table><thead><tr><th>TYPE</th><th>ID / REF</th><th>TITLE / PAYEE</th><th>DEPARTMENT</th><th>AMOUNT</th><th>STATUS / DATE</th></tr></thead><tbody>
                        {proj.requests.map(r => <tr key={r.id}><td>Request</td><td className="ref">{r.id}</td><td>{r.title}</td><td>{r.department}</td><td className="amount">{fmt(r.amount)}</td><td>{r.status} ({r.date})</td></tr>)}
                        {proj.vouchers.map(v => <tr key={v.id}><td>Voucher</td><td className="ref">{v.id}</td><td>{v.payee} — {v.description}</td><td>{v.department}</td><td className="amount">{fmt(v.approvedAmount)}</td><td>{v.paymentStatus} ({v.paymentDate || "Pending"})</td></tr>)}
                        {proj.payments.map(p => <tr key={p.voucherId + p.date}><td>Payment</td><td className="ref">{p.voucherId}</td><td>{p.description}</td><td>—</td><td className="amount" style={{ color: "#168366" }}>{fmt(p.amount)}</td><td>{p.date} ({p.method})</td></tr>)}
                      </tbody></table></div>
                    )}
                    {!proj.requests.length && !proj.vouchers.length && !proj.payments.length && <div className="empty">No activity for this project.</div>}
                  </div>
                ))
              )}
            </>
          ) :
          activeReport === "Payment voucher register" && reportData ? (
            <>
              {reportData.data.length === 0 ? <div className="empty">No vouchers found for the selected period.</div> : (
                <div className="table-wrap"><table><thead><tr><th>VOUCHER #</th><th>REQUEST</th><th>PAYEE</th><th>DEPARTMENT</th><th>FUND</th><th>PROJECT</th><th>AMOUNT</th><th>APPROVAL</th><th>PAYMENT</th><th>PAYMENT DATE</th><th>METHOD</th><th>REF</th><th>CREATED</th></tr></thead><tbody>
                  {reportData.data.map(v => <tr key={v.voucherNumber}><td className="ref">{v.voucherNumber}</td><td>{v.requestTitle}<br/><small>{v.requestId}</small></td><td>{v.payee}</td><td>{v.department}</td><td>{v.fund}</td><td>{v.project}</td><td className="amount">{fmt(v.approvedAmount)}</td><td><span className={`status ${v.approvalStatus === "Approved" ? "success" : "warning"}`}>{v.approvalStatus}</span></td><td><span className={`status ${v.paymentStatus === "Paid" ? "success" : "neutral"}`}>{v.paymentStatus}</span></td><td>{v.paymentDate || "—"}</td><td>{v.paymentMethod || "—"}</td><td>{v.paymentRef || "—"}</td><td>{v.createdDate}</td></tr>)}
                </tbody></table></div>
              )}
            </>
          ) :
          activeReport === "Approval activity" && reportData ? (
            <>
              {reportData.data.length === 0 ? <div className="empty">No approval activity found for the selected period.</div> : (
                <div className="table-wrap"><table><thead><tr><th>ACTION</th><th>RECORD TYPE</th><th>RECORD ID</th><th>ACTOR</th><th>ROLE</th><th>TIMESTAMP</th><th>REASON</th></tr></thead><tbody>
                  {reportData.data.map(log => <tr key={log.id}><td><b>{log.action}</b></td><td>{log.recordType}</td><td className="ref">{log.recordId}</td><td>{log.actor} <small>({log.actorEmail})</small></td><td>{log.actorRole}</td><td>{new Date(log.timestamp).toLocaleString("en-GB")}</td><td>{log.reason || "—"}</td></tr>)}
                </tbody></table></div>
              )}
            </>
          ) : (
            <div className="empty">No data available for this report.</div>
          )
        }
      </div>
    );
  }

  return (
    <div className="report-grid">
      {Object.entries(reportConfigs).map(([title, { icon: Icon, desc }]) => (
        <div key={title} className="report-card" onClick={() => handleOpenReport(title)} style={{ cursor: "pointer" }}>
          <div className="metric-icon blue"><Icon size={19} /></div>
          <h3>{title}</h3>
          <p>{desc}</p>
          <button className="text-btn" onClick={e => { e.stopPropagation(); handleOpenReport(title); }}><ArrowUpRight size={15} /> Open report</button>
        </div>
      ))}
    </div>
  );
}
function SettingsPage({accessToken,user}) {
  const [activeTab, setActiveTab] = useState("profile");
  const [profileForm, setProfileForm] = useState({ name: user?.name || "" });
  const [passwordForm, setPasswordForm] = useState({ currentPassword: "", newPassword: "", confirmPassword: "" });
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);
  const [preferences, setPreferences] = useState({ theme: "light", emailNotifications: true });

  const fmtRole = (role) => {
    const colors = { Employee: "neutral", Director: "warning", "Executive Director": "purple" };
    return <span className={`status ${colors[role] || "neutral"}`}>{role}</span>;
  };

  const handleProfileSave = async e => {
    e.preventDefault();
    setError("");
    setNotice("");
    if (!profileForm.name.trim()) {
      setError("Name is required");
      return;
    }
    setLoading(true);
    try {
      const response = await fetch(`${API_BASE}/auth/profile`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ name: profileForm.name.trim() })
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "Failed to update profile");
      setNotice("Profile updated successfully");
    } catch (err) {
      setError(err.message || "Failed to update profile");
    } finally {
      setLoading(false);
    }
  };

  const handlePasswordChange = async e => {
    e.preventDefault();
    setError("");
    setNotice("");
    if (passwordForm.newPassword !== passwordForm.confirmPassword) {
      setError("New passwords do not match");
      return;
    }
    if (passwordForm.newPassword.length < 12) {
      setError("Password must be at least 12 characters");
      return;
    }
    setLoading(true);
    try {
      const response = await fetch(`${API_BASE}/auth/change-password`, {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword: passwordForm.currentPassword, newPassword: passwordForm.newPassword })
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "Failed to change password");
      setNotice("Password changed successfully. You will remain logged in.");
      setPasswordForm({ currentPassword: "", newPassword: "", confirmPassword: "" });
    } catch (err) {
      setError(err.message || "Failed to change password");
    } finally {
      setLoading(false);
    }
  };

  const handlePreferenceChange = (key, value) => {
    setPreferences(prev => ({ ...prev, [key]: value }));
    localStorage.setItem(`settings.${key}`, value);
  };

  useEffect(() => {
    const savedTheme = localStorage.getItem("settings.theme");
    const savedNotifications = localStorage.getItem("settings.emailNotifications");
    if (savedTheme) setPreferences(p => ({ ...p, theme: savedTheme }));
    if (savedNotifications !== null) setPreferences(p => ({ ...p, emailNotifications: savedNotifications === "true" }));
  }, []);

  const depts = user?.departments?.map(d => d.name).join(", ") || "—";

  return (
    <div className="panel" style={{ maxWidth: 720, margin: "0 auto" }}>
      <div className="panel-title"><h2>Settings</h2><p>Manage your personal account and preferences</p></div>

      <div style={{ display: "flex", gap: 8, marginBottom: 20, borderBottom: "1px solid #E8ECF1", paddingBottom: 12, flexWrap: "wrap" }}>
        {["profile", "security", "preferences"].map(tab => (
          <button
            key={tab}
            className={`secondary-btn ${activeTab === tab ? "active" : ""}`}
            onClick={() => { setActiveTab(tab); setError(""); setNotice(""); }}
            style={{ background: activeTab === tab ? "#17365D" : "#fff", color: activeTab === tab ? "#fff" : "#42536A", borderColor: activeTab === tab ? "#17365D" : "#DFE5EC" }}
          >
            {tab.charAt(0).toUpperCase() + tab.slice(1)}
          </button>
        ))}
      </div>

      {error && <div className="info-note" style={{ color: "#C65D56", marginBottom: 16 }} role="alert">{error}</div>}
      {notice && <div className="info-note" style={{ color: "#168366", marginBottom: 16 }} role="status">{notice}</div>}

      {activeTab === "profile" && (
        <>
          <div className="form-row" style={{ gridTemplateColumns: "1fr", gap: 0 }}>
            <label><small>Full Name</small><input type="text" value={profileForm.name} onChange={e => setProfileForm({...profileForm, name: e.target.value})} disabled={loading} /></label>
            <label><small>Company Email</small><input type="email" value={user?.email || ""} disabled style={{ background: "#F4F6F9", cursor: "not-allowed" }} /></label>
            <label><small>Role</small><div style={{ paddingTop: 7 }}>{fmtRole(user?.role)}</div></label>
            <label><small>Assigned Department(s)</small><div style={{ paddingTop: 7 }}>{depts}</div></label>
            <label><small>Account Status</small><div style={{ paddingTop: 7 }}><span className={`status ${user?.active ? "success" : "danger"}`}>{user?.active ? "Active" : "Inactive"}</span></div></label>
          </div>
          <div style={{ marginTop: 20, textAlign: "right" }}>
            <button className="primary-btn" onClick={handleProfileSave} disabled={loading}>
              {loading ? "Saving…" : "Save Changes"}
            </button>
          </div>
        </>
      )}

      {activeTab === "security" && (
        <form onSubmit={handlePasswordChange}>
          <div className="form-row" style={{ gridTemplateColumns: "1fr", gap: 0 }}>
            <label><small>Current Password</small><input type="password" value={passwordForm.currentPassword} onChange={e => setPasswordForm({...passwordForm, currentPassword: e.target.value})} disabled={loading} required /></label>
            <label><small>New Password (min 12 chars)</small><input type="password" value={passwordForm.newPassword} onChange={e => setPasswordForm({...passwordForm, newPassword: e.target.value})} disabled={loading} required minLength={12} /></label>
            <label><small>Confirm New Password</small><input type="password" value={passwordForm.confirmPassword} onChange={e => setPasswordForm({...passwordForm, confirmPassword: e.target.value})} disabled={loading} required /></label>
          </div>
          <p className="muted" style={{ marginTop: 8 }}>Your current password is required for verification. This uses the same secure password change mechanism as the login flow.</p>
          <div style={{ marginTop: 20, textAlign: "right" }}>
            <button type="submit" className="primary-btn" disabled={loading}>
              {loading ? "Changing…" : "Change Password"}
            </button>
          </div>
        </form>
      )}

      {activeTab === "preferences" && (
        <div>
          <div className="form-row" style={{ gridTemplateColumns: "1fr", gap: 0, alignItems: "center" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "12px 0" }}>
              <div><strong>Theme</strong><small style={{ display: "block", color: "#8A96A5" }}>Choose your preferred color scheme</small></div>
              <select value={preferences.theme} onChange={e => handlePreferenceChange("theme", e.target.value)} style={{ padding: "8px 12px", borderRadius: 7, border: "1px solid #DFE5EC" }}>
                <option value="light">Light (default)</option>
                <option value="dark">Dark</option>
                <option value="system">System preference</option>
              </select>
            </div>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "12px 0" }}>
              <div><strong>Email Notifications</strong><small style={{ display: "block", color: "#8A96A5" }}>Receive email updates for approvals, returns, and submissions</small></div>
              <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
                <input type="checkbox" checked={preferences.emailNotifications} onChange={e => handlePreferenceChange("emailNotifications", e.target.checked)} />
                <span className={`status ${preferences.emailNotifications ? "success" : "neutral"}`} style={{ minWidth: 70, justifyContent: "center" }}>{preferences.emailNotifications ? "Enabled" : "Disabled"}</span>
              </label>
            </div>
          </div>
          <p className="muted" style={{ marginTop: 12 }}>Preferences are stored locally in your browser. Theme support depends on future design system updates.</p>
        </div>
      )}
    </div>
  );
}
function UsersPage({accessToken,currentUserId}) {
 const [users,setUsers]=useState([]);
 const [departments,setDepartments]=useState([]);
 const [loading,setLoading]=useState(true);
 const [submitting,setSubmitting]=useState(false);
 const [actionId,setActionId]=useState("");
 const [error,setError]=useState("");
 const [notice,setNotice]=useState("");
 const [showForm,setShowForm]=useState(false);
 const [editingId,setEditingId]=useState("");
 const [createdCredentials,setCreatedCredentials]=useState(null);
 const [filters,setFilters]=useState({query:"",role:"",departmentId:"",active:""});
 const [form,setForm]=useState({name:"",email:"",role:"Employee",departmentIds:[]});

 useEffect(()=>{
  const controller=new AbortController();
  (async()=>{
   setLoading(true);setError("");
   try {
    const headers={Authorization:`Bearer ${accessToken}`};
    const [usersResponse,departmentsResponse]=await Promise.all([
     fetch(`${API_BASE}/users`,{headers,signal:controller.signal}),
     fetch(`${API_BASE}/users/departments`,{headers,signal:controller.signal})
    ]);
    const [usersBody,departmentsBody]=await Promise.all([
     usersResponse.json().catch(()=>({})),
     departmentsResponse.json().catch(()=>({}))
    ]);
    if(!usersResponse.ok) throw new Error(usersBody.error||"Unable to load users");
    if(!departmentsResponse.ok) throw new Error(departmentsBody.error||"Unable to load departments");
    setUsers(usersBody.users);
    setDepartments(departmentsBody.departments);
   } catch(loadError) {
    if(loadError.name!=="AbortError") setError(loadError.message||"Unable to load user management data");
   } finally {
    if(!controller.signal.aborted) setLoading(false);
   }
  })();
  return ()=>controller.abort();
 },[accessToken]);

 const toggleDepartment=departmentId=>{
  setForm(current=>({
   ...current,
   departmentIds:current.departmentIds.includes(departmentId)
    ? current.departmentIds.filter(id=>id!==departmentId)
    : [...current.departmentIds,departmentId]
  }));
 };
 const changeRole=role=>setForm(current=>({...current,role,departmentIds:[]}));
 const closeForm=()=>{
  setShowForm(false);
  setEditingId("");
  setForm({name:"",email:"",role:"Employee",departmentIds:[]});
 };
 const openCreate=()=>{
  setError("");setNotice("");setCreatedCredentials(null);
  setEditingId("");
  setForm({name:"",email:"",role:"Employee",departmentIds:[]});
  setShowForm(true);
 };
 const openEdit=user=>{
  setError("");setNotice("");setCreatedCredentials(null);
  setEditingId(user.id);
  setForm({
   name:user.name,
   email:user.email,
   role:user.role,
   departmentIds:user.departments.map(department=>department.id)
  });
  setShowForm(true);
 };

 const saveUser=async event=>{
  event.preventDefault();setError("");setNotice("");setCreatedCredentials(null);
  if((form.role==="Employee"&&form.departmentIds.length!==1)
   ||(form.role==="Director"&&form.departmentIds.length===0)
   ||(form.role==="Executive Director"&&form.departmentIds.length!==0)) {
   setError(form.role==="Employee"
    ?"Select exactly one department for an employee."
    :form.role==="Director"
     ?"Select at least one department for a director."
     :"Executive Directors have organization-wide access and no department assignment.");
   return;
  }
  setSubmitting(true);
  try {
   const editing=Boolean(editingId);
   const response=await fetch(editing?`${API_BASE}/users/${editingId}`:`${API_BASE}/users`,{
    method:editing?"PATCH":"POST",
    headers:{Authorization:`Bearer ${accessToken}`,"Content-Type":"application/json"},
    body:JSON.stringify(editing
     ?{name:form.name,role:form.role,departmentIds:form.departmentIds}
     :{name:form.name,email:form.email,role:form.role,departmentIds:form.departmentIds})
   });
   const body=await response.json().catch(()=>({}));
   if(!response.ok) throw new Error(body.error||`Unable to ${editing?"update":"create"} user`);
   setUsers(current=>editing
    ?current.map(user=>user.id===body.user.id?body.user:user)
    :[body.user,...current]);
   if(!editing) {
    setCreatedCredentials({name:body.user.name,email:body.user.email,password:body.temporaryPassword});
    setNotice(`Account created for ${body.user.name}. Share the temporary password securely.`);
   } else {
    setNotice(`Account details updated for ${body.user.name}.`);
   }
   closeForm();
  } catch(saveError) {
   setError(saveError.message||"Unable to save user details");
  } finally {
   setSubmitting(false);
  }
 };

 const setAccountActive=async user=>{
  const active=!user.active;
  const verb=active?"activate":"deactivate";
  if(!window.confirm(`${active?"Activate":"Deactivate"} ${user.name}'s account?`)) return;
  setError("");setNotice("");setCreatedCredentials(null);setActionId(user.id);
  try {
   const response=await fetch(`${API_BASE}/users/${user.id}`,{
    method:"PATCH",
    headers:{Authorization:`Bearer ${accessToken}`,"Content-Type":"application/json"},
    body:JSON.stringify({active})
   });
   const body=await response.json().catch(()=>({}));
   if(!response.ok) throw new Error(body.error||`Unable to ${verb} user`);
   setUsers(current=>current.map(currentUser=>currentUser.id===body.user.id?body.user:currentUser));
   setNotice(`Account ${active?"activated":"deactivated"} for ${body.user.name}.`);
  } catch(actionError) {
   setError(actionError.message||`Unable to ${verb} user`);
  } finally {
   setActionId("");
  }
 };

 const filteredUsers=users.filter(user=>{
  const matchesQuery=[user.name,user.email,user.role,...user.departments.map(department=>department.name)]
   .join(" ").toLowerCase().includes(filters.query.trim().toLowerCase());
  const matchesRole=!filters.role||user.role===filters.role;
  const matchesDepartment=!filters.departmentId||user.departments.some(department=>department.id===filters.departmentId);
  const matchesActive=filters.active===""||String(user.active)===filters.active;
  return matchesQuery&&matchesRole&&matchesDepartment&&matchesActive;
 });

 return <div className="panel">
  <div className="panel-title">
   <div><h3>Users & access</h3><p>Manage user accounts, roles and department access.</p></div>
   <button type="button" className="primary-btn" onClick={()=>showForm?closeForm():openCreate()}>
    <Plus size={16}/> {showForm?"Cancel": "Add user"}
   </button>
  </div>
  {error&&<div className="info-note" role="alert">{error}</div>}
  {notice&&<div className="info-note" role="status">{notice}</div>}
  {createdCredentials&&<div className="temporary-password" role="status">
   <div><b>Temporary password for {createdCredentials.name}</b><p>Shown once. Share it securely; the user must change it at first login.</p></div>
   <label className="sr-only" htmlFor="temporary-password">Temporary password</label>
   <input id="temporary-password" type="text" readOnly autoComplete="off" value={createdCredentials.password} onFocus={event=>event.target.select()}/>
   <button type="button" className="secondary-btn" onClick={()=>setCreatedCredentials(null)}>Dismiss</button>
  </div>}
  {showForm&&<form className="form-modal user-form" onSubmit={saveUser}>
   <div className="user-form-heading"><div className="eyebrow">{editingId?"EDIT ACCOUNT":"NEW ACCOUNT"}</div><h4>{editingId?"Update user details":"Create user account"}</h4></div>
   <div className="form-row">
    <label>Full name<input required maxLength={200} value={form.name} onChange={event=>setForm({...form,name:event.target.value})}/></label>
    {!editingId&&<label>Company email<input required type="email" maxLength={320} autoComplete="email" value={form.email} onChange={event=>setForm({...form,email:event.target.value})}/></label>}
    {editingId&&<label>Company email<input type="email" value={form.email} disabled readOnly/></label>}
   </div>
   <div className="form-row">
    <label>Role<select value={form.role} disabled={editingId===currentUserId} onChange={event=>changeRole(event.target.value)}>
     <option value="Employee">Employee</option>
     <option value="Director">Director</option>
     <option value="Executive Director">Executive Director</option>
    </select>{editingId===currentUserId&&<small className="muted">Your Executive Director role cannot be changed here.</small>}</label>
    <div className="role-guidance">{form.role==="Employee"
     ?"Employees must belong to exactly one department."
     :form.role==="Director"
      ?"Directors may supervise one or more departments."
      :"Executive Directors have organization-wide access."}</div>
   </div>
   {form.role!=="Executive Director"&&<fieldset className="department-options">
    <legend>Department assignments</legend>
    {departments.map(department=><label key={department.id}>
     <input type="checkbox" checked={form.departmentIds.includes(department.id)} onChange={()=>toggleDepartment(department.id)}/>
     {department.name}
    </label>)}
    {departments.length===0&&<p className="muted">No departments are available.</p>}
    <small className="muted">{form.role==="Employee"?"Choose exactly one department.":"Choose all departments this Director supervises."}</small>
   </fieldset>}
   <div className="modal-actions">
    <button className="secondary-btn" type="button" onClick={closeForm} disabled={submitting}>Cancel</button>
    <button className="primary-btn" type="submit" disabled={submitting||loading||(form.role!=="Executive Director"&&departments.length===0)}>
     {submitting?(editingId?"Saving…":"Creating…"):(editingId?"Save changes":"Create account")}
    </button>
   </div>
  </form>}
  <div className="user-filters">
   <label className="searchbox"><Search size={16}/><input aria-label="Search users" placeholder="Search name, email or department…" value={filters.query} onChange={event=>setFilters({...filters,query:event.target.value})}/></label>
   <label><span>Role</span><select aria-label="Filter by role" value={filters.role} onChange={event=>setFilters({...filters,role:event.target.value})}>
    <option value="">All roles</option><option value="Employee">Employee</option><option value="Director">Director</option><option value="Executive Director">Executive Director</option>
   </select></label>
   <label><span>Department</span><select aria-label="Filter by department" value={filters.departmentId} onChange={event=>setFilters({...filters,departmentId:event.target.value})}>
    <option value="">All departments</option>{departments.map(department=><option key={department.id} value={department.id}>{department.name}</option>)}
   </select></label>
   <label><span>Status</span><select aria-label="Filter by account status" value={filters.active} onChange={event=>setFilters({...filters,active:event.target.value})}>
    <option value="">All statuses</option><option value="true">Active</option><option value="false">Inactive</option>
   </select></label>
  </div>
  {loading?<div className="empty">Loading users and departments…</div>
   :error&&users.length===0?<div className="empty">Unable to display user accounts.</div>
   :<div className="table-wrap"><table className="users-table"><thead><tr><th>EMPLOYEE</th><th>COMPANY EMAIL</th><th>ROLE</th><th>DEPARTMENT(S)</th><th>STATUS</th><th>CREATED</th><th>ACTIONS</th></tr></thead><tbody>
    {filteredUsers.map(user=><tr key={user.id}>
     <td><b>{user.name}</b></td>
     <td>{user.email}</td>
     <td>{user.role}</td>
     <td>{user.departments.map(department=>department.name).join(", ")||"Organization-wide"}</td>
     <td><span className={`status ${user.active?"success":"neutral"}`}><i/>{user.active?"Active":"Inactive"}</span></td>
     <td>{new Date(user.createdAt).toLocaleDateString(undefined,{year:"numeric",month:"short",day:"numeric"})}</td>
     <td className="user-actions">
      <button type="button" className="secondary-btn" onClick={()=>openEdit(user)}>Edit</button>
      {user.id!==currentUserId&&<button type="button" className={user.active?"danger-btn":"secondary-btn"} disabled={actionId===user.id} onClick={()=>setAccountActive(user)}>
       {actionId===user.id?(user.active?"Deactivating…":"Activating…"):(user.active?"Deactivate":"Activate")}
      </button>}
     </td>
    </tr>)}
   </tbody></table>{filteredUsers.length===0&&<div className="empty">{users.length===0?"No user accounts found.":"No users match these filters."}</div>}</div>}
 </div>;
}
export default App;
