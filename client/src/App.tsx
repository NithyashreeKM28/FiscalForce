import { lazy, Suspense, useEffect, useState } from 'react';
import {
  AlertTriangle, ArrowDownRight, ArrowUpRight, BarChart3, Bell, Building2,
  CheckCircle2, CircleDollarSign, Clock3, FileText, Landmark, LayoutDashboard,
  LogOut, MapPin, Menu, Send, ShieldCheck, UserRound, WalletCards, X, Truck,
  ArrowRight, Plus, Languages, RefreshCw, Navigation
} from 'lucide-react';
import { io } from 'socket.io-client';
import QRCode from 'qrcode';
import './App.css';

const API = 'http://localhost:4000';
const BranchMap=lazy(()=>import('./BranchMap'));
const CashCharts=lazy(()=>import('./CashCharts'));

type User = { id:number; name:string; email:string; role:string; bankId?:number|null; branchId?:number|null };

function api(path:string, token:string|null, options:RequestInit = {}) {
  return fetch(`${API}${path}`, {
    ...options,
    headers: { 'Content-Type':'application/json', ...(token ? { Authorization:`Bearer ${token}` } : {}), ...options.headers }
  }).then(async response => {
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Request failed');
    return data;
  });
}

const demoAccounts = [
  { email:'customer@liquiditylink.demo', label:'Customer', role:'customer' },
  { email:'bank@liquidflow.demo', label:'Bank Admin', role:'bank_admin' },
  { email:'branch@liquidflow.demo', label:'Branch Manager', role:'branch_manager' },
  { email:'ops@liquidflow.demo', label:'Cash Ops', role:'cash_ops' },
  { email:'driver1@liquidflow.demo', label:'Cash Van Driver', role:'driver' },
  { email:'platform@liquidflow.demo', label:'Platform Admin', role:'platform_admin' }
];

function App() {
  const [token,setToken] = useState(localStorage.getItem('ll-token'));
  const [user,setUser] = useState<User|null>(null);
  const [loading,setLoading] = useState(true);

  useEffect(() => {
    if (!token) { setLoading(false); return; }
    api('/api/auth/me',token).then(setUser).catch(() => { localStorage.removeItem('ll-token'); setToken(null); }).finally(() => setLoading(false));
  },[token]);

  if (loading) return <div className="loading"><div className="spinner"/></div>;
  if (!token || !user) return <Login onLogin={(t,u) => { localStorage.setItem('ll-token',t); setToken(t); setUser(u); }} />;
  return <Shell user={user} token={token} onLogout={() => { localStorage.removeItem('ll-token'); setToken(null); setUser(null); }} />;
}

function Login({onLogin}:{onLogin:(token:string,user:User)=>void}) {
  const [email,setEmail] = useState('customer@liquiditylink.demo');
  const [password,setPassword] = useState('Demo@123');
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  async function submit(e:React.FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      const data = await api('/api/auth/login',null,{method:'POST',body:JSON.stringify({email,password})});
      onLogin(data.token,data.user);
    } catch (err:any) { setError(err.message); } finally { setBusy(false); }
  }
  return (
    <main className="login-page">
      <section className="login-brand">
        <div className="brand-mark"><Landmark size={28}/></div>
        <h1>LIQUID<span>FLOW</span></h1>
        <p>Intelligent cash distribution and liquidity operations</p>
        <div className="brand-orbit"><div><Building2/><span>Bank</span></div><div><WalletCards/><span>Customer</span></div></div>
      </section>
      <section className="login-panel">
        <div className="login-card">
          <div className="mobile-brand"><Landmark/><strong>LiquidityLink</strong></div>
          <p className="eyebrow">SECURE PORTAL</p>
          <h2>Welcome back</h2>
          <p className="muted">Sign in to continue to LiquidityLink</p>
          <form onSubmit={submit}>
            <label>Email address<input type="email" value={email} onChange={e=>setEmail(e.target.value)} required/></label>
            <label>Password<input type="password" value={password} onChange={e=>setPassword(e.target.value)} required/></label>
            {error && <div className="form-error">{error}</div>}
            <button className="primary full" disabled={busy}>{busy?'Signing in...':'Sign in'}<ArrowUpRight size={17}/></button>
          </form>
          <div className="demo-logins">
            <p>Demo accounts</p>
            <div>{demoAccounts.map(a=><button key={a.email} onClick={()=>setEmail(a.email)} className={email===a.email?'active':''}>{a.label}</button>)}</div>
          </div>
          <div className="secure-note"><ShieldCheck size={15}/> Protected by role-based access control</div>
        </div>
      </section>
    </main>
  );
}

function Shell({user,token,onLogout}:{user:User;token:string;onLogout:()=>void}) {
  const [section,setSection] = useState('Overview');
  const [menu,setMenu] = useState(false);
  const [toast,setToast] = useState('');
  const [language,setLanguage]=useState(localStorage.getItem('liquidflow-language')||'en');
  const isCustomer = user.role === 'customer';
  const isDriver=user.role==='driver';
  const items = isCustomer
    ? ['Overview','New request','My requests','Linked accounts','Branch map','Bank comparison','Notifications']
    : isDriver ? ['My trips']
      : user.role === 'platform_admin'
      ? ['Overview']
        : user.role==='cash_ops'
          ? ['Overview','Customer requests','Liquidity analysis','Branches','Funding options','Alerts','Transfers','Fleet map','Audit logs']
          : user.role==='branch_manager'||user.role==='branch_admin'
            ? ['Overview','Customer requests','Branches','Transfers','Audit logs']
            : ['Overview','Customer requests','Liquidity analysis','Branches','Funding options','Alerts','Transfers','Fleet map','Audit logs'];
  useEffect(()=>{
    const socket=io(API,{auth:{token}});
    const refresh=()=>window.dispatchEvent(new Event('liquidflow:refresh'));
    socket.on('notification',(event:{title:string;message:string})=>{setToast(`${event.title}: ${event.message}`);window.setTimeout(()=>setToast(''),6000);refresh();});
    ['request-update','cash-balance-updated','cash-reserved','transfer-update','vehicle-location','demo-reset'].forEach(eventName=>socket.on(eventName,refresh));
    return ()=>{socket.disconnect();};
  },[token]);
  useEffect(()=>setMenu(false),[section]);
  return (
    <div className="app-shell">
      <aside className={menu?'sidebar open':'sidebar'}>
        <div className="sidebar-brand"><div className="brand-mark small"><Landmark/></div><strong>LIQUID<span>FLOW</span></strong></div>
        <nav>{items.map(item=><button key={item} className={section===item?'active':''} onClick={()=>setSection(item)}>
          {navIcon(item)}<span>{item}</span>{item==='Customer requests'&&<b>LIVE</b>}
        </button>)}</nav>
        <div className="sidebar-user"><div className="avatar">{user.name.split(' ').map(n=>n[0]).join('')}</div><div><strong>{user.name}</strong><span>{roleName(user.role)}</span></div><button onClick={onLogout}><LogOut/></button></div>
      </aside>
      {menu&&<button className="backdrop" aria-label="Close menu" onClick={()=>setMenu(false)}/>}
      <main className="main">
        <header className="topbar">
          <button className="menu-button" onClick={()=>setMenu(true)}><Menu/></button>
          <div><p>LIQUIDFLOW</p><span>{roleName(user.role)}</span></div>
          <div className="top-actions"><button className="language-button" aria-label="Toggle English or Kannada" onClick={()=>{const next=language==='en'?'kn':'en';setLanguage(next);localStorage.setItem('liquidflow-language',next);window.dispatchEvent(new Event('liquidflow:language'))}}><Languages size={17}/><span>{language==='en'?'ಕನ್ನಡ':'EN'}</span></button><button><Bell/><i/></button><div className="avatar small-avatar">{user.name.split(' ').map(n=>n[0]).join('')}</div></div>
        </header>
        <div className="content">
          {toast&&<button className="toast" onClick={()=>setToast('')}><Bell size={16}/>{toast}<X size={15}/></button>}
          {isCustomer ? <CustomerView section={section} token={token} onNavigate={setSection}/> : isDriver ? <DriverTrips token={token}/> : user.role==='platform_admin' ? <PlatformView token={token}/> : <BankView section={section} token={token}/>}
        </div>
      </main>
    </div>
  );
}

function navIcon(name:string) {
  const icons:[string,React.ReactNode][]=[['Overview',<LayoutDashboard/>],['New request',<Send/>],['My requests',<FileText/>],['Linked accounts',<WalletCards/>],['Branch map',<MapPin/>],['Bank comparison',<BarChart3/>],['Notifications',<Bell/>],['Customer requests',<UserRound/>],['Liquidity analysis',<CircleDollarSign/>],['Branches',<MapPin/>],['Funding options',<Landmark/>],['Alerts',<AlertTriangle/>],['Transfers',<ArrowRight/>],['Fleet map',<Truck/>],['My trips',<Truck/>],['Audit logs',<ShieldCheck/>]];
  return icons.find(i=>i[0]===name)?.[1] || <LayoutDashboard/>;
}
function roleName(role:string){ return ({customer:'Customer',bank_admin:'Bank Administrator',branch_admin:'Branch Administrator',branch_manager:'Branch Manager',cash_ops:'Cash Operations Manager',driver:'Cash Van Driver',platform_admin:'Platform Administrator'} as Record<string,string>)[role] || role; }

function CustomerView({section,token,onNavigate}:{section:string;token:string;onNavigate:(section:string)=>void}) {
  if (section==='New request') return <NewRequest token={token}/>;
  if (section==='My requests') return <MyRequests token={token}/>;
  if (section==='Linked accounts') return <LinkedAccounts token={token}/>;
  if (section==='Branch map') return <CustomerMap token={token}/>;
  if (section==='Bank comparison') return <BankComparison token={token}/>;
  if (section==='Notifications') return <Notifications token={token}/>;
  return <CustomerOverview token={token} onNavigate={onNavigate}/>;
}

function PageTitle({eyebrow,title,subtitle,action}:{eyebrow:string;title:string;subtitle:string;action?:React.ReactNode}) {
  const [language,setLanguage]=useState(localStorage.getItem('liquidflow-language')||'en');
  useEffect(()=>{const update=()=>setLanguage(localStorage.getItem('liquidflow-language')||'en');window.addEventListener('liquidflow:language',update);return ()=>window.removeEventListener('liquidflow:language',update)},[]);
  const translations:Record<string,string>={'Liquidity overview':'ದ್ರವ್ಯತೆ ಅವಲೋಕನ','Request cash':'ನಗದು ವಿನಂತಿ','My cash requests':'ನನ್ನ ನಗದು ವಿನಂತಿಗಳು','Linked accounts':'ಲಿಂಕ್ ಮಾಡಿದ ಖಾತೆಗಳು','Nearby cash branches':'ಹತ್ತಿರದ ನಗದು ಶಾಖೆಗಳು','Compare banks':'ಬ್ಯಾಂಕುಗಳನ್ನು ಹೋಲಿಸಿ','Notifications':'ಅಧಿಸೂಚನೆಗಳು','Welcome back':'ಮತ್ತೆ ಸ್ವಾಗತ','Request funds':'ನಗದು ವಿನಂತಿಸಿ','Branch network':'ಶಾಖೆಗಳ ಜಾಲ'};
  return <div className="page-title"><div><p>{eyebrow}</p><h1>{language==='kn'?(translations[title]||title):title}</h1><span>{language==='kn'?(translations[subtitle]||subtitle):subtitle}</span></div>{action}</div>;
}

function CustomerOverview({token,onNavigate}:{token:string;onNavigate:(section:string)=>void}) {
  const [requests,setRequests] = useState<any[]>([]);
  const [accounts,setAccounts] = useState<any[]>([]);
  useEffect(()=>{
    const load=()=>{api('/api/requests',token).then(setRequests).catch(()=>setRequests([]));api('/api/customers/accounts',token).then(setAccounts).catch(()=>setAccounts([]));};
    load();window.addEventListener('liquidflow:refresh',load);return ()=>window.removeEventListener('liquidflow:refresh',load);
  },[token]);
  const active=requests.filter(r=>['Submitted','Pending','Under Review','Approved','Ready for Collection','Delayed'].includes(r.status));
  return <>
    <PageTitle eyebrow="CUSTOMER PORTAL" title="Welcome back" subtitle="Your cash and account activity at a glance"/>
    <section className="metric-grid">
      <Metric label="Linked accounts" value={String(accounts.length)} detail="Across participating banks" icon={<WalletCards/>} tone="blue"/>
      <Metric label="Active requests" value={String(active.length)} detail="Awaiting bank response" icon={<Clock3/>} tone="amber"/>
      <Metric label="Available balance" value={`₹${(accounts.reduce((sum,a)=>sum+a.balance,0)/100000).toFixed(1)} L`} detail="Simulated linked account balances" icon={<CircleDollarSign/>} tone="green"/>
      <Metric label="Notifications" value="View" detail="Latest participating bank updates" icon={<Bell/>} tone="violet"/>
    </section>
    <div className="dashboard-grid">
      <section className="panel request-panel"><div className="panel-heading"><div><p>ACTIVE REQUEST</p><h3>Latest cash request</h3></div><span className="live"><i/>Live</span></div>
        {requests[0]?<div className="active-request"><div className="token-ring"><Landmark/></div><div><span>{requests[0].public_id}</span><h3>₹{Number(requests[0].amount).toLocaleString('en-IN')}</h3><p>{requests[0].bank_name} • {requests[0].branch_name || 'Branch selection pending'}</p></div><div className="status-chip">{requests[0].status}</div></div>:<EmptyState icon={<Send/>} title="No requests yet" text="Submit a cash requirement to get started."/>}
      </section>
      <section className="panel"><div className="panel-heading"><div><p>QUICK ACTIONS</p><h3>Manage cash</h3></div></div><div className="quick-actions"><button onClick={()=>onNavigate('New request')}><Send/><span>Request cash</span></button><button onClick={()=>onNavigate('Bank comparison')}><BarChart3/><span>Compare banks</span></button><button onClick={()=>onNavigate('Branch map')}><MapPin/><span>Find a branch</span></button></div></section>
    </div>
  </>;
}

function Metric({label,value,detail,icon,tone}:{label:string;value:string;detail:string;icon:React.ReactNode;tone:string}) {
  return <div className={`metric ${tone}`}><div className="metric-icon">{icon}</div><div><p>{label}</p><h2>{value}</h2><span>{detail}</span></div></div>;
}

function NewRequest({token}:{token:string}) {
  const [accounts,setAccounts] = useState<any[]>([]);
  const [accountId,setAccountId] = useState('');
  const [branches,setBranches] = useState<any[]>([]);
  const [branchId,setBranchId] = useState('');
  const [amount,setAmount] = useState('50000');
  const [purpose,setPurpose] = useState('Personal/Household');
  const [urgency,setUrgency] = useState('Normal');
  const [scheduledAt,setScheduledAt] = useState('');
  const [denominations,setDenominations] = useState<Record<string,number>>({'500':100});
  const [document,setDocument] = useState<File|null>(null);
  const [message,setMessage] = useState('');
  const [alternatives,setAlternatives] = useState<any[]>([]);
  useEffect(()=>{api('/api/customers/accounts',token).then(a=>{setAccounts(a);setAccountId(String(a.find((account:any)=>account.bank_code==='SBI')?.id||a[0]?.id||''));});},[token]);
  useEffect(()=>{
    const account=accounts.find(a=>String(a.id)===accountId);
    if(!account){setBranches([]);return;}
    api(`/api/customer/branches?bankId=${account.bank_id}`,token).then((rows:any[])=>{setBranches(rows);setBranchId(String(rows[0]?.id||''));}).catch((error:any)=>setMessage(error.message));
  },[accountId,accounts,token]);
  function setRequestAmount(value:string) {
    setAmount(value);
    let remaining=Number(value)||0;
    const notes:Record<string,number>={};
    for(const denomination of [500,200,100,50,20,10]){notes[String(denomination)]=Math.floor(remaining/denomination);remaining%=denomination;}
    setDenominations(notes);
  }
  async function submit(e:React.FormEvent) {
    e.preventDefault();setMessage('');setAlternatives([]);
    try {
      const body={accountId:Number(accountId),branchId:Number(branchId)||undefined,amount:Number(amount),purpose,urgency,scheduledAt:scheduledAt?new Date(scheduledAt).toISOString():undefined,
        denominations:Object.fromEntries(Object.entries(denominations).filter(([,count])=>count>0))};
      const request=await api('/api/requests',token,{method:'POST',body:JSON.stringify(body)});
      if(document){
        const formData=new FormData();formData.append('document',document);
        const response=await fetch(`${API}/api/requests/${request.id}/documents`,{method:'POST',headers:{Authorization:`Bearer ${token}`},body:formData});
        if(!response.ok){const issue=await response.json();throw new Error(issue.error||'Document upload failed');}
      }
      setMessage(`Request ${request.public_id} submitted.${request.branchAvailability===false?' The selected branch has limited availability. Select a recommended alternative.':''}`);
      setAlternatives(request.alternativeBranches||[]);
    } catch(err:any){setMessage(err.message);}
  }
  return <>
    <PageTitle eyebrow="SMART WITHDRAWAL" title="Request cash" subtitle="LIQUIDFLOW routes your requirement to the selected bank"/>
    <form className="request-form panel" onSubmit={submit}>
      <div className="form-section"><h3>1. Select account</h3><div className="account-options">{accounts.map(a=><label key={a.id} className={String(accountId)===String(a.id)?'selected':''}><input type="radio" name="account" checked={String(accountId)===String(a.id)} onChange={()=>setAccountId(String(a.id))}/><Landmark/><div><strong>{a.bank_name}</strong><span>{a.account_name} • {a.account_number}</span></div><b>₹{Number(a.balance).toLocaleString('en-IN')}</b></label>)}</div></div>
      <div className="form-section"><h3>2. Branch and collection time</h3><div className="form-grid"><label>Preferred branch<select value={branchId} onChange={e=>setBranchId(e.target.value)}>{branches.map(branch=><option key={branch.id} value={branch.id}>{branch.name} · {branch.availability} availability</option>)}</select></label><label>Collection date and time<input type="datetime-local" value={scheduledAt} onChange={e=>setScheduledAt(e.target.value)}/></label><label>Urgency<select value={urgency} onChange={e=>setUrgency(e.target.value)}><option>Normal</option><option>Urgent</option></select></label></div></div>
      <div className="form-section"><h3>3. Amount, purpose and denominations</h3><div className="form-grid"><label>Amount (₹)<input type="number" min="10" step="10" value={amount} onChange={e=>setRequestAmount(e.target.value)}/></label><label>Purpose<select value={purpose} onChange={e=>setPurpose(e.target.value)}><option>Personal/Household</option><option>Business</option><option>Wedding</option><option>Education</option></select></label><label>Supporting document (PDF/JPG/PNG)<input type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" onChange={e=>setDocument(e.target.files?.[0]||null)}/></label></div><div className="denomination-inputs">{[500,200,100,50,20,10].map(note=><label key={note}>₹{note}<input type="number" min="0" value={denominations[String(note)]||0} onChange={e=>setDenominations({...denominations,[String(note)]:Number(e.target.value)})}/></label>)}</div><span className="form-hint">Denomination total: ₹{Object.entries(denominations).reduce((sum,[note,count])=>sum+Number(note)*count,0).toLocaleString('en-IN')}</span></div>
      {alternatives.length>0&&<div className="alternative-box"><strong>Suggested alternative branches</strong>{alternatives.map(branch=><button type="button" key={branch.id} onClick={()=>setBranchId(String(branch.id))}>{branch.name} · {branch.address}<ArrowRight size={14}/></button>)}</div>}
      {message&&<div className={message.includes('submitted')?'form-success':'form-error'}>{message}</div>}
      <button className="primary" disabled={!accountId||!branchId}>Submit cash request<Send size={16}/></button>
    </form>
  </>;
}

function LinkedAccounts({token}:{token:string}) {
  const [accounts,setAccounts]=useState<any[]>([]);
  const [banks,setBanks]=useState<any[]>([]);
  const [bankId,setBankId]=useState('');
  const [accountNumber,setAccountNumber]=useState('');
  const [accountName,setAccountName]=useState('My savings');
  const [accountType,setAccountType]=useState('Savings');
  const [message,setMessage]=useState('');
  async function load(){const [linked,participants]=await Promise.all([api('/api/customers/accounts',token),api('/api/banks',token)]);setAccounts(linked);setBanks(participants);if(!bankId)setBankId(String(participants[0]?.id||''));}
  useEffect(()=>{load().catch((error:any)=>setMessage(error.message));},[token]);
  async function link(e:React.FormEvent){e.preventDefault();setMessage('');try{await api('/api/customers/accounts',token,{method:'POST',body:JSON.stringify({bankId:Number(bankId),accountNumber,accountName,accountType})});setAccountNumber('');setMessage('Simulated account linked and verified.');load();}catch(error:any){setMessage(error.message)}}
  async function remove(id:number){try{await api(`/api/customers/accounts/${id}`,token,{method:'DELETE'});load();}catch(error:any){setMessage(error.message)}}
  return <><PageTitle eyebrow="SIMULATED BANK LINKING" title="Linked accounts" subtitle="Securely manage your participating bank relationships"/><form className="panel link-account-form" onSubmit={link}><h3>Link a participating bank account</h3><div className="form-grid"><label>Bank<select value={bankId} onChange={e=>setBankId(e.target.value)}>{banks.map(bank=><option key={bank.id} value={bank.id}>{bank.name}</option>)}</select></label><label>Account number<input required minLength={8} maxLength={18} pattern="[0-9]{8,18}" value={accountNumber} onChange={e=>setAccountNumber(e.target.value)} placeholder="8-18 digit demo account"/></label><label>Account name<input required minLength={2} value={accountName} onChange={e=>setAccountName(e.target.value)}/></label><label>Account type<select value={accountType} onChange={e=>setAccountType(e.target.value)}><option>Savings</option><option>Current</option></select></label></div><p className="form-hint">Simulation only: never enter real bank credentials, PINs or OTPs. A demo balance is assigned.</p>{message&&<div className={message.includes('linked')?'form-success':'form-error'}>{message}</div>}<button className="primary">Link simulated account<Plus size={16}/></button></form><div className="linked-account-grid">{accounts.map(account=><article className="panel linked-account" key={account.id}><div className="bank-logo"><Landmark/></div><div className="linked-account-info"><strong>{account.bank_name}</strong><span>{account.account_name} · {account.account_type}</span><span>{account.account_number} · {account.verification_status}</span></div><b>₹{Number(account.balance).toLocaleString('en-IN')}</b><button className="text-button" onClick={()=>remove(account.id)}>Unlink</button></article>)}</div></>;
}

function CustomerMap({token}:{token:string}) {
  const [branches,setBranches]=useState<any[]>([]);
  const [error,setError]=useState('');
  useEffect(()=>{
    api('/api/customers/accounts',token).then(async accounts=>{
      const bankIds=[...new Set(accounts.map((account:any)=>account.bank_id))];
      const results=await Promise.all(bankIds.map(bankId=>api(`/api/customer/branches?bankId=${bankId}`,token)));
      setBranches(results.flat());
    }).catch((issue:any)=>setError(issue.message));
  },[token]);
  return <><PageTitle eyebrow="PARTICIPATING NETWORK" title="Nearby cash branches" subtitle="Indicative availability only; exact branch reserves remain confidential"/>{error&&<div className="form-error">{error}</div>}<BranchMap branches={branches} vehicles={[]} height="560px"/></>;
}

function MyRequests({token}:{token:string}) {
  const [requests,setRequests] = useState<any[]>([]);
  const [qr,setQr]=useState<{url:string;request:any}|null>(null);
  const [timeline,setTimeline]=useState<{request:any;events:any[]}|null>(null);
  async function load(){setRequests(await api('/api/requests',token));}
  useEffect(()=>{load();window.addEventListener('liquidflow:refresh',load);return ()=>window.removeEventListener('liquidflow:refresh',load)},[token]);
  async function cancel(id:number){try{await api(`/api/requests/${id}/cancel`,token,{method:'PATCH'});load();}catch(e:any){alert(e.message)}}
  async function showQr(request:any){try{const data=await api(`/api/requests/${request.id}/collection-token`,token);setQr({url:await QRCode.toDataURL(data.token,{width:240,margin:1}),request});}catch(error:any){alert(error.message)}}
  async function showHistory(request:any){try{const events=await api(`/api/requests/${request.id}/history`,token);setTimeline({request,events})}catch(error:any){alert(error.message)}}
  return <>
    <PageTitle eyebrow="REQUEST HISTORY" title="My cash requests" subtitle="Follow each request through to cash collection"/>
    <div className="table-panel panel"><table><thead><tr><th>Request</th><th>Bank / Branch</th><th>Amount</th><th>Status</th><th>Updated</th><th>Actions</th></tr></thead><tbody>{requests.map(r=><tr key={r.id}><td><strong>{r.public_id}</strong><span>{r.purpose}</span></td><td>{r.bank_name}<span>{r.branch_name||'Branch not selected'}</span></td><td>₹{Number(r.amount).toLocaleString('en-IN')}</td><td><Status status={r.status}/></td><td>{new Date(r.updated_at).toLocaleString()}</td><td className="table-actions"><button className="text-button" onClick={()=>showHistory(r)}>Track</button>{['Ready for Collection','Approved'].includes(r.status)&&<button className="text-button" onClick={()=>showQr(r)}>Collection QR</button>}{['Submitted','Pending','Under Review','Approved','Ready for Collection'].includes(r.status)&&<button className="text-button" onClick={()=>cancel(r.id)}>Cancel</button>}{r.status==='Completed'&&<button className="text-button" onClick={()=>window.print()}>Receipt</button>}</td></tr>)}</tbody></table>{!requests.length&&<EmptyState icon={<FileText/>} title="No requests" text="Requests you submit will appear here."/>}</div>
    {qr&&<div className="modal-backdrop" onClick={()=>setQr(null)}><div className="modal-card" onClick={e=>e.stopPropagation()}><button className="modal-close" onClick={()=>setQr(null)}><X/></button><p className="eyebrow">COLLECTION TOKEN</p><h2>{qr.request.public_id}</h2><p>Present this QR code at the selected branch.</p><img src={qr.url} alt="Cash collection QR code"/><strong>₹{Number(qr.request.amount).toLocaleString('en-IN')}</strong></div></div>}
    {timeline&&<div className="modal-backdrop" onClick={()=>setTimeline(null)}><div className="modal-card history-card" onClick={e=>e.stopPropagation()}><button className="modal-close" onClick={()=>setTimeline(null)}><X/></button><p className="eyebrow">LIVE REQUEST HISTORY</p><h2>{timeline.request.public_id}</h2><div className="timeline">{timeline.events.map(event=><div key={event.id}><i/><strong>{event.status}</strong><span>{event.note}</span><time>{new Date(event.created_at).toLocaleString()}</time></div>)}</div></div></div>}
  </>;
}

function BankComparison({token}:{token:string}) {
  const [amount,setAmount] = useState('50000');
  const [rows,setRows] = useState<any[]>([]);
  async function compare(){setRows(await api('/api/availability/compare',token,{method:'POST',body:JSON.stringify({amount:Number(amount)})}));}
  useEffect(()=>{compare()},[token]);
  return <>
    <PageTitle eyebrow="AVAILABILITY ENGINE" title="Compare banks" subtitle="View live deterministic availability responses"/>
    <div className="compare-bar panel"><label>Required amount (₹)<input type="number" value={amount} onChange={e=>setAmount(e.target.value)}/></label><button className="primary" onClick={compare}>Compare availability<BarChart3 size={16}/></button></div>
    <div className="comparison-grid">{rows.map((r,i)=><section className="panel bank-card" key={r.bankId}><div className="bank-card-head"><div className="bank-logo"><Landmark/></div><div><h3>{r.bankName}</h3><span>{r.freshness}</span></div>{i===0&&<b>RECOMMENDED</b>}</div><div className="confidence"><div><span>Confidence</span><strong>{r.confidence}%</strong></div><div className="progress"><i style={{width:`${r.confidence}%`}}/></div></div><dl><div><dt>Coverage</dt><dd>{r.available?'Available':'Limited'}</dd></div><div><dt>Estimated time</dt><dd>{r.estimatedTime}</dd></div><div><dt>Suitable branch</dt><dd>{r.branch}</dd></div></dl></section>)}</div>
  </>;
}

function Notifications({token}:{token:string}) {
  const [items,setItems]=useState<any[]>([]);
  useEffect(()=>{const load=()=>api('/api/notifications',token).then(setItems);load();window.addEventListener('liquidflow:refresh',load);return ()=>window.removeEventListener('liquidflow:refresh',load)},[token]);
  return <><PageTitle eyebrow="COMMUNICATION CENTER" title="Notifications" subtitle="Updates from participating banks"/><div className="notification-list">{items.map(n=><article className="panel" key={n.id}><div className="notification-icon"><Bell/></div><div><h3>{n.title}</h3><p>{n.message}</p></div><time>{new Date(n.created_at).toLocaleString()}</time></article>)}</div></>;
}

function BankView({section,token}:{section:string;token:string}) {
  if(section==='Customer requests') return <BankRequests token={token}/>;
  if(section==='Branches') return <Branches token={token}/>;
  if(section==='Funding options') return <Funding token={token}/>;
  if(section==='Alerts') return <Alerts token={token}/>;
  if(section==='Transfers') return <Transfers token={token}/>;
  if(section==='Fleet map') return <Fleet token={token}/>;
  if(section==='Audit logs') return <Audit token={token}/>;
  if(section==='Liquidity analysis') return <Liquidity token={token}/>;
  return <BankOverview token={token}/>;
}

function Transfers({token}:{token:string}) {
  const [recommendations,setRecommendations]=useState<any[]>([]);
  const [transfers,setTransfers]=useState<any[]>([]);
  const [fleet,setFleet]=useState<any>({vehicles:[],drivers:[]});
  const [message,setMessage]=useState('');
  async function load(){
    const [suggestions,rows,resources]=await Promise.all([
      api('/api/bank/transfers/recommendations',token),api('/api/bank/transfers',token),api('/api/bank/fleet/vehicles',token)
    ]);
    setRecommendations(suggestions);setTransfers(rows);setFleet(resources);
  }
  useEffect(()=>{const refresh=()=>load().catch((error:any)=>setMessage(error.message));refresh();window.addEventListener('liquidflow:refresh',refresh);return ()=>window.removeEventListener('liquidflow:refresh',refresh)},[token]);
  async function propose(item:any){
    try{await api('/api/bank/transfers',token,{method:'POST',body:JSON.stringify({sourceBranchId:item.sourceBranchId,destinationBranchId:item.destinationBranchId,amount:item.amount})});setMessage('Transfer proposal saved. Assign a vehicle and driver for approval.');load();}
    catch(error:any){setMessage(error.message)}
  }
  async function approve(transfer:any){
    const vehicle=fleet.vehicles.find((item:any)=>item.status==='Available'&&item.capacity>=transfer.amount);
    const driver=fleet.drivers.find((item:any)=>!fleet.vehicles.some((van:any)=>van.driver_id===item.id&&van.status!=='Available'));
    if(!vehicle||!driver){setMessage('No available vehicle and driver can be assigned.');return;}
    try{await api(`/api/bank/transfers/${transfer.id}/approve`,token,{method:'POST',body:JSON.stringify({vehicleId:vehicle.id,driverId:driver.id})});setMessage(`Approved ${transfer.public_id} and assigned ${vehicle.vehicle_code} to ${driver.name}.`);load();}
    catch(error:any){setMessage(error.message)}
  }
  async function receive(transfer:any){
    try{await api(`/api/bank/transfers/${transfer.id}/receive`,token,{method:'POST',body:JSON.stringify({})});setMessage(`${transfer.public_id} reconciled; destination inventory updated.`);load();}
    catch(error:any){setMessage(error.message)}
  }
  return <><PageTitle eyebrow="CASH REDISTRIBUTION" title="Inter-branch transfers" subtitle="Approve and reconcile secure physical-cash movements"/>
    {message&&<div className={message.includes('saved')||message.includes('Approved')||message.includes('reconciled')?'form-success':'form-error'}>{message}</div>}
    <div className="transfer-layout"><section className="panel transfer-panel"><div className="panel-heading"><div><p>SHORTAGE MATCHING</p><h3>Recommended transfers</h3></div><button className="icon-button" onClick={()=>load()}><RefreshCw size={16}/></button></div>{recommendations.length?recommendations.map((item,index)=><article className="recommendation-row" key={`${item.sourceBranchId}-${item.destinationBranchId}`}><div className="recommendation-index">{index+1}</div><div className="recommendation-copy"><strong>{item.sourceBranch} <ArrowRight size={13}/> {item.destinationBranch}</strong><span>₹{item.amount.toLocaleString('en-IN')} · {item.distanceKm} km · ~{item.estimatedTravelMinutes} min</span><small>{item.reason}</small></div><button className="secondary" onClick={()=>propose(item)}>Propose</button></article>):<EmptyState icon={<CheckCircle2/>} title="No shortage matches" text="Current branch forecasts do not require a transfer."/>}</section>
      <section className="panel transfer-panel"><div className="panel-heading"><div><p>TRANSFER REGISTER</p><h3>Approval and reconciliation</h3></div></div>{transfers.map(transfer=><article className="transfer-row" key={transfer.id}><div className="transfer-row-heading"><strong>{transfer.public_id}</strong><Status status={transfer.status}/></div><span>{transfer.source_branch} → {transfer.destination_branch}</span><b>₹{transfer.amount.toLocaleString('en-IN')}</b>{transfer.vehicle_code&&<small>{transfer.vehicle_code} · {transfer.driver_name||'Driver assigned'}</small>}{transfer.status==='Proposed'&&<button className="primary compact" onClick={()=>approve(transfer)}>Approve & assign vehicle</button>}{transfer.status==='Arrived'&&<button className="primary compact" onClick={()=>receive(transfer)}>Verify cash received</button>}</article>)}{!transfers.length&&<EmptyState icon={<Truck/>} title="No transfer proposals" text="Suggested shortage transfers will appear here."/>}</section>
    </div>
  </>;
}

function Fleet({token}:{token:string}) {
  const [data,setData]=useState<any>({branches:[],vehicles:[]});
  useEffect(()=>{
    const load=()=>api('/api/bank/fleet/map',token).then(setData);
    load().catch(()=>{});window.addEventListener('liquidflow:refresh',load);return ()=>window.removeEventListener('liquidflow:refresh',load);
  },[token]);
  return <><PageTitle eyebrow="FLEET OPERATIONS" title="Cash van tracking" subtitle="OpenStreetMap view · Blue vehicle markers are demo GPS"/><BranchMap branches={data.branches} vehicles={data.vehicles} height="620px"/><div className="fleet-cards">{data.vehicles.map((vehicle:any)=><article className="panel fleet-card" key={vehicle.id}><Truck/><div><strong>{vehicle.vehicle_code}</strong><span>{vehicle.driver_name||'Driver unassigned'} · {vehicle.status}</span>{vehicle.transfer_code&&<span>{vehicle.transfer_code} · ₹{Number(vehicle.transfer_amount).toLocaleString('en-IN')}</span>}<small>Last GPS update: {vehicle.last_gps_at?new Date(vehicle.last_gps_at).toLocaleString():'No update'} · Simulated unless driver enables device location</small></div></article>)}</div></>;
}

function DriverTrips({token}:{token:string}) {
  const [trips,setTrips]=useState<any[]>([]);
  const [message,setMessage]=useState('');
  async function load(){setTrips(await api('/api/driver/trips',token))}
  useEffect(()=>{const refresh=()=>load().catch((error:any)=>setMessage(error.message));refresh();window.addEventListener('liquidflow:refresh',refresh);return ()=>window.removeEventListener('liquidflow:refresh',refresh)},[token]);
  async function action(trip:any,type:string,body:any={}){
    try{await api(`/api/driver/trips/${trip.id}/${type}`,token,{method:'POST',body:JSON.stringify(body)});setMessage(`${trip.public_id}: ${type.replaceAll('-',' ')} confirmed.`);load();}
    catch(error:any){setMessage(error.message)}
  }
  async function shareGps(trip:any){
    if(!navigator.geolocation){await action(trip,'gps',{simulated:true});return;}
    navigator.geolocation.getCurrentPosition(position=>action(trip,'gps',{latitude:position.coords.latitude,longitude:position.coords.longitude,simulated:false}),
      ()=>action(trip,'gps',{simulated:true}),{enableHighAccuracy:true,timeout:7000});
  }
  return <><PageTitle eyebrow="DRIVER MOBILE PORTAL" title="My assigned trips" subtitle="Confirm loading, share location, and close out each cash delivery"/>
    {message&&<div className={message.includes('confirmed')?'form-success':'form-error'}>{message}</div>}
    {!trips.length?<EmptyState icon={<Truck/>} title="No assigned trips" text="Approved vehicle assignments appear here."/>:<div className="driver-trip-grid">{trips.map(trip=><article className="panel driver-trip" key={trip.id}><div className="transfer-row-heading"><strong>{trip.public_id}</strong><Status status={trip.status}/></div><h3>{trip.source_branch} <ArrowRight size={15}/> {trip.destination_branch}</h3><div className="driver-trip-info"><span>{trip.vehicle_code}</span><strong>₹{Number(trip.amount).toLocaleString('en-IN')}</strong></div>{trip.delay_reason&&<div className="form-error">Delay reported: {trip.delay_reason}</div>}<div className="driver-actions">{trip.status==='Approved'&&<button className="primary" onClick={()=>action(trip,'load')}>Confirm loading</button>}{trip.status==='Loading'&&<button className="primary" onClick={()=>action(trip,'start')}>Start journey</button>}{trip.status==='In Transit'&&<><button className="secondary" onClick={()=>shareGps(trip)}><Navigation size={14}/> Share device GPS</button><button className="secondary" onClick={()=>action(trip,'gps',{simulated:true})}>Simulate GPS step</button><button className="secondary" onClick={()=>{const reason=prompt('Reason for trip delay');if(reason)action(trip,'delay',{reason})}}>Report delay</button><button className="primary" onClick={()=>action(trip,'arrive')}>Confirm arrival</button></>}</div><p className="form-hint">Device GPS is permission-based. Demo playback is labelled simulated.</p></article>)}</div>}
  </>;
}

function BankOverview({token}:{token:string}) {
  const [data,setData]=useState<any>(null);
  useEffect(()=>{
    const load=()=>api('/api/bank/liquidity/overview',token).then(setData);
    load();window.addEventListener('liquidflow:refresh',load);return ()=>window.removeEventListener('liquidflow:refresh',load);
  },[token]);
  if(!data)return <div className="loading inline"><div className="spinner"/></div>;
  return <>
    <PageTitle eyebrow="BANK OPERATIONS" title="Liquidity overview" subtitle="Live physical cash and request position · simulated bank data"/>
    <section className="metric-grid bank-metrics">
      <Metric label={data.availableLiquidity===null?'Bank liquidity':'Available liquidity'} value={data.availableLiquidity===null?'Restricted':`₹${(data.availableLiquidity/10000000).toFixed(0)} Cr`} detail={data.availableLiquidity===null?'Bank-level values restricted':'Overall financial liquidity'} icon={<CircleDollarSign/>} tone="blue"/>
      <Metric label="Allocatable physical cash" value={`₹${(data.allocatableCash/100000).toFixed(1)} L`} detail={`₹${(data.committedCash/100000).toFixed(1)} L committed`} icon={<WalletCards/>} tone="green"/>
      <Metric label="Projected physical cash" value={`₹${(data.projectedPhysicalCash/100000).toFixed(1)} L`} detail={`${data.branchShortages} branch below reserve`} icon={<ArrowUpRight/>} tone="amber"/>
      <Metric label="Pending requests" value={String(data.pendingRequests)} detail={`₹${(data.pendingAmount/100000).toFixed(1)} L requested`} icon={<Clock3/>} tone="violet"/>
    </section>
    <div className="dashboard-grid wide-chart">
      <section className="panel chart-panel"><div className="panel-heading"><div><p>PHYSICAL CASH POSITION</p><h3>Cash vs allocatable</h3></div><span className="simulation-label">Simulated data</span></div><Suspense fallback={<div className="loading inline"><div className="spinner"/></div>}><CashCharts variant="physical" data={data.branches}/></Suspense></section>
      <section className="panel branch-position"><div className="panel-heading"><div><p>BRANCH POSITION</p><h3>Cash status</h3></div></div>{data.branches.slice(0,4).map((b:any)=><div className="branch-row" key={b.id}><div><strong>{b.name}</strong><span>₹{(b.cash_available/100000).toFixed(1)} L physical · ₹{(b.allocatableCash/100000).toFixed(1)} L allocatable</span></div><Status status={b.cash_available<b.minimum_reserve?'Critical':b.allocatableCash>2000000?'Surplus':'Normal'}/></div>)}</section>
    </div>
  </>;
}

function BankRequests({token}:{token:string}) {
  const [requests,setRequests]=useState<any[]>([]);
  const [filter,setFilter]=useState('');
  const [branches,setBranches]=useState<any[]>([]);
  const [message,setMessage]=useState('');
  async function load(){setRequests(await api(`/api/bank/requests${filter?`?status=${encodeURIComponent(filter)}`:''}`,token));}
  useEffect(()=>{const refresh=()=>load().catch((error:any)=>setMessage(error.message));refresh();api('/api/bank/branches',token).then(setBranches);window.addEventListener('liquidflow:refresh',refresh);return ()=>window.removeEventListener('liquidflow:refresh',refresh)},[token,filter]);
  async function action(id:number,type:'approve'|'reject'|'respond'|'complete',body:any={}){try{const result=await api(`/api/bank/requests/${id}/${type}`,token,{method:'POST',body:JSON.stringify(body)});setMessage(type==='approve'?`Approved. A customer QR token was generated for ${result.public_id}.`:`${result.public_id} updated.`);load();}catch(e:any){setMessage(e.message)}}
  async function inspectDocuments(id:number){
    try{
      const documents=await api(`/api/bank/requests/${id}/documents`,token);
      if(!documents.length){setMessage('No supporting documents attached.');return;}
      const firstDocument=documents[0];
      const response=await fetch(`${API}/api/bank/documents/${firstDocument.id}/download`,{headers:{Authorization:`Bearer ${token}`}});
      if(!response.ok)throw new Error('Document could not be retrieved');
      const link=document.createElement('a');link.href=URL.createObjectURL(await response.blob());link.download=firstDocument.original_name;link.click();URL.revokeObjectURL(link.href);
    }catch(error:any){setMessage(error.message)}
  }
  async function approve(request:any){
    let branchId=request.branch_id;
    if(!branchId&&branches.length===1)branchId=branches[0].id;
    if(!branchId){const choices=branches.map((branch:any)=>`${branch.id}: ${branch.name}`).join('\n');const chosen=prompt(`Select a branch ID:\n${choices}`,String(branches[0]?.id||''));if(!chosen)return;branchId=Number(chosen);}
    await action(request.id,'approve',{branchId,estimatedTime:'Within 2 hours'});
  }
  return <>
    <PageTitle eyebrow="CUSTOMER COMMUNICATION" title="Withdrawal requests" subtitle="Review routed customer requests and authorize branch cash"/>
    {message&&<div className={message.startsWith('Approved')||message.includes('updated')?'form-success':'form-error'}>{message}</div>}
    <div className="filter-row">{['','Submitted','Pending','Under Review','Cash Availability Checked','Delayed','Ready for Collection','Rejected','Completed'].map(f=><button key={f} className={filter===f?'active':''} onClick={()=>setFilter(f)}>{f||'All'}</button>)}</div>
    <div className="table-panel panel"><table><thead><tr><th>Request</th><th>Customer / account</th><th>Amount</th><th>Urgency</th><th>Status</th><th>Action</th></tr></thead><tbody>{requests.map(r=><tr key={r.id}><td><strong>{r.public_id}</strong><span>{r.branch_name||'No branch selected'}{r.scheduled_at?` · ${new Date(r.scheduled_at).toLocaleString()}`:''}</span></td><td>{r.customer_name}<span>{r.account_number}</span></td><td>₹{Number(r.amount).toLocaleString('en-IN')}</td><td>{r.urgency}</td><td><Status status={r.status}/></td><td><div className="row-actions">{['Submitted','Pending','Under Review','Cash Availability Checked'].includes(r.status)&&<><button className="approve" onClick={()=>approve(r)}><CheckCircle2/>Approve</button><button className="reject" onClick={()=>{const reason=prompt('Enter rejection reason');if(reason)action(r.id,'reject',{reason})}}><X/>Reject</button><button className="secondary" onClick={()=>inspectDocuments(r.id)}>Documents</button></>}{['Submitted','Pending'].includes(r.status)&&<button className="secondary" onClick={()=>action(r.id,'respond',{status:'Under Review',reason:'Bank staff reviewing cash and account eligibility'})}>Review</button>}{r.status==='Ready for Collection'&&<button className="approve" onClick={()=>{const token=prompt('Scan/enter customer collection token');if(token)action(r.id,'complete',{token})}}><CheckCircle2/>Verify QR & complete</button>}</div></td></tr>)}</tbody></table>{!requests.length&&<EmptyState icon={<UserRound/>} title="No matching requests" text="Routed customer requests appear here in real time."/>}</div>
  </>;
}

function Liquidity({token}:{token:string}) {
  const [data,setData]=useState<any>(null);
  const [projection,setProjection]=useState<any[]>([]);
  const [forecasts,setForecasts]=useState<any[]>([]);
  const [increase,setIncrease]=useState('30');
  const [delay,setDelay]=useState('0');
  const [simulation,setSimulation]=useState<any>(null);
  const [error,setError]=useState('');
  useEffect(()=>{
    const load=()=>Promise.all([api('/api/bank/liquidity/overview',token),api('/api/bank/liquidity/projections',token),api('/api/bank/forecasts',token)])
      .then(([overview,projections,demand])=>{setData(overview);setProjection(projections.projections);setForecasts(demand);})
      .catch((issue:any)=>setError(issue.message));
    load();window.addEventListener('liquidflow:refresh',load);return ()=>window.removeEventListener('liquidflow:refresh',load);
  },[token]);
  async function simulate(){try{setSimulation(await api('/api/bank/liquidity/simulate',token,{method:'POST',body:JSON.stringify({withdrawalIncreasePercent:Number(increase),delayedReplenishmentHours:Number(delay)})}));setError('')}catch(error:any){setError(error.message)}}
  if(!data)return null;
  return <>
    <PageTitle eyebrow="CASH LIQUIDITY ENGINE" title="Liquidity analysis" subtitle="Physical-cash forecast is kept separate from bank funding liquidity"/>
    {error&&<div className="form-error">{error}</div>}
    <section className="metric-grid">
      <Metric label="Physical cash" value={`₹${(data.physicalCash/100000).toFixed(1)} L`} detail="Recorded across authorized branches" icon={<WalletCards/>} tone="blue"/>
      <Metric label="Allocatable cash" value={`₹${(data.allocatableCash/100000).toFixed(1)} L`} detail="After reserves and commitments" icon={<CircleDollarSign/>} tone="green"/>
      <Metric label="Projected physical gap" value={`₹${(data.projectedCashGap/100000).toFixed(1)} L`} detail="Expected cash vs branch reserve" icon={<AlertTriangle/>} tone="amber"/>
      <Metric label="Financial funding gap" value={data.fundingGap===null?'Restricted':`₹${(data.fundingGap/10000000).toFixed(1)} Cr`} detail="Separate bank-level liquidity measure" icon={<ArrowDownRight/>} tone="violet"/>
    </section>
    <section className="panel projection-panel"><div className="panel-heading"><div><p>PROJECTED CASH POSITION</p><h3>Cash coverage by time horizon</h3></div><span className="simulation-label">Baseline simulation</span></div><Suspense fallback={<div className="loading inline"><div className="spinner"/></div>}><CashCharts variant="projection" data={projection}/></Suspense><div className="table-panel"><table><thead><tr><th>Horizon</th><th>Projected physical cash</th><th>Projected allocatable</th><th>Baseline demand</th><th>Projected gap</th></tr></thead><tbody>{projection.map(item=><tr key={item.horizon}><td>{item.horizon}</td><td>₹{item.projectedPhysicalCash.toLocaleString('en-IN')}</td><td>₹{item.projectedAllocatableCash.toLocaleString('en-IN')}</td><td>₹{item.projectedDemand.toLocaleString('en-IN')}</td><td>₹{item.projectedGap.toLocaleString('en-IN')}</td></tr>)}</tbody></table></div></section>
    <section className="panel forecast-panel"><div className="panel-heading"><div><p>DEMAND FORECAST</p><h3>Branch demand and replenishment needs</h3></div><span className="simulation-label">Weekday historical-average baseline</span></div><div className="forecast-grid">{forecasts.map(item=><article key={item.branchId}><strong>{item.branchName}</strong><span>Expected demand · ₹{item.predictedDemand.toLocaleString('en-IN')}</span><span>Allocatable · ₹{item.allocatableCash.toLocaleString('en-IN')}</span><div className="forecast-bar"><i style={{width:`${Math.min(100,item.predictedDemand/Math.max(1,item.allocatableCash)*100)}%`}}/></div><Status status={item.shortage?'Shortage':'Covered'}/><small>{item.sampleCount} weekday samples · {item.confidence}% baseline confidence</small></article>)}</div><p className="form-hint">Demonstration data and a transparent statistical baseline; festival and agricultural events are not configured.</p></section>
    <div className="simulation panel"><div><p>WHAT-IF STRESS TEST</p><h3>Simulate surge and delayed replenishment</h3><span>No actual cash records are changed by simulations.</span></div><label>Demand increase<select value={increase} onChange={e=>setIncrease(e.target.value)}>{[10,20,30,50].map(value=><option key={value} value={value}>{value}%</option>)}<option value="75">Custom: 75%</option></select></label><label>Replenishment delay<select value={delay} onChange={e=>setDelay(e.target.value)}>{[0,4,8,24].map(value=><option key={value} value={value}>{value} hours</option>)}</select></label><button className="primary" onClick={simulate}>Run simulation</button></div>
    {simulation&&<section className="table-panel panel"><h3>Simulation · Additional requirement ₹{simulation.additionalCashRequired.toLocaleString('en-IN')}</h3><p className="form-hint">{simulation.model}</p><table><thead><tr><th>Branch</th><th>Current cash</th><th>Projected cash</th><th>Revised demand</th><th>Additional requirement</th><th>Shortage time</th></tr></thead><tbody>{simulation.affectedBranches.map((branch:any)=><tr key={branch.id}><td>{branch.name}</td><td>₹{branch.currentCash.toLocaleString('en-IN')}</td><td>₹{branch.projectedCash.toLocaleString('en-IN')}</td><td>₹{branch.revisedDemand.toLocaleString('en-IN')}</td><td>₹{branch.additionalCash.toLocaleString('en-IN')}</td><td>{branch.shortageHours?`${branch.shortageHours}h`:'No forecast shortage'}</td></tr>)}</tbody></table></section>}
  </>;
}

function Branches({token}:{token:string}) {
  const [branches,setBranches]=useState<any[]>([]);
  const [message,setMessage]=useState('');
  const [editing,setEditing]=useState<number|null>(null);
  async function load(){setBranches(await api('/api/bank/branches',token))}
  useEffect(()=>{const refresh=()=>load().catch((error:any)=>setMessage(error.message));refresh();window.addEventListener('liquidflow:refresh',refresh);return ()=>window.removeEventListener('liquidflow:refresh',refresh)},[token]);
  async function updateCash(branch:any){
    const raw=prompt(`Enter verified physical cash balance for ${branch.name}`,String(branch.cash_available));
    if(raw===null)return;
    try{await api(`/api/bank/branches/${branch.id}/inventory`,token,{method:'POST',body:JSON.stringify({cashAvailable:Number(raw)})});setMessage('Branch cash inventory updated and audit logged.');load()}catch(error:any){setMessage(error.message)}
  }
  return <><PageTitle eyebrow="PHYSICAL CASH" title="Branch network" subtitle="Physical cash, reserves, commitments and denomination stock"/>{message&&<div className="form-success">{message}</div>}<div className="branch-grid">{branches.map(branch=><section className="panel branch-card" key={branch.id}><div className="branch-card-icon"><Building2/></div><div><h3>{branch.name}</h3><p><MapPin/> {branch.address}</p></div><div className="branch-cash"><span>Physical cash · allocatable</span><strong>₹{(branch.cash_available/100000).toFixed(1)} L · ₹{(branch.allocatableCash/100000).toFixed(1)} L</strong></div><div className="branch-facts"><span>Reserve <b>₹{Number(branch.minimum_reserve).toLocaleString('en-IN')}</b></span><span>Commitments <b>₹{Number(branch.commitments).toLocaleString('en-IN')}</b></span><span>Projected cash <b>₹{Number(branch.projectedCash).toLocaleString('en-IN')}</b></span></div><div className="reserve-bar"><i style={{width:`${Math.min(100,branch.cash_available/Math.max(1,branch.minimum_reserve)*25)}%`}}/></div><div className="branch-footer"><Status status={branch.cash_available<branch.minimum_reserve?'Critical':branch.allocatableCash>2000000?'Surplus':'Normal'}/><button className="secondary" onClick={()=>updateCash(branch)}>Reconcile cash</button><button className="secondary" onClick={()=>setEditing(editing===branch.id?null:branch.id)}>Denominations</button></div>{editing===branch.id&&<DenominationEditor branchId={branch.id} token={token}/>}</section>)}</div></>;
}

function DenominationEditor({branchId,token}:{branchId:number;token:string}) {
  const [inventory,setInventory]=useState<Record<string,number>>({});
  const [message,setMessage]=useState('');
  useEffect(()=>{api(`/api/bank/branches/${branchId}/denominations`,token).then((rows:any[])=>setInventory(Object.fromEntries(rows.map(row=>[String(row.denomination),row.note_count])))).catch((error:any)=>setMessage(error.message))},[branchId,token]);
  async function save(){
    try{await api(`/api/bank/branches/${branchId}/denominations`,token,{method:'PUT',body:JSON.stringify({inventory:[500,200,100,50,20,10].map(denomination=>({denomination,noteCount:Number(inventory[String(denomination)]||0)}))})});setMessage('Denominations saved.');}
    catch(error:any){setMessage(error.message)}
  }
  return <div className="denomination-editor"><strong>Branch note inventory</strong><div>{[500,200,100,50,20,10].map(note=><label key={note}>₹{note}<input type="number" min="0" value={inventory[String(note)]||0} onChange={event=>setInventory({...inventory,[String(note)]:Number(event.target.value)})}/></label>)}</div><button className="secondary" onClick={save}>Save denominations</button>{message&&<small>{message}</small>}</div>;
}

function Funding({token}:{token:string}) {
  const [options,setOptions]=useState<any[]>([]);
  const [recommendation,setRecommendation]=useState<any>(null);
  const [gap,setGap]=useState('25000000');
  const [deadline,setDeadline]=useState('2 PM');
  const [error,setError]=useState('');
  async function evaluate(){
    try{
      const [listed,ranked]=await Promise.all([api(`/api/bank/funding/options?gap=${Number(gap)}`,token),api('/api/bank/funding/recommend',token,{method:'POST',body:JSON.stringify({gap:Number(gap),requiredBy:deadline})})]);
      setOptions(listed);setRecommendation(ranked);setError('');
    }catch(issue:any){setError(issue.message)}
  }
  useEffect(()=>{evaluate()},[token]);
  return <><PageTitle eyebrow="FUNDING ENGINE" title="Funding options" subtitle="Illustrative funding liquidity only; no borrowing is initiated"/><div className="funding-controls panel"><label>Required funding gap (₹)<input type="number" min="1" value={gap} onChange={event=>setGap(event.target.value)}/></label><label>Required by<input value={deadline} onChange={event=>setDeadline(event.target.value)} placeholder="e.g. 2 PM"/></label><button className="primary" onClick={evaluate}>Compare options</button></div>{error&&<div className="form-error">{error}</div>}{recommendation&&<div className="recommendation panel"><div className="recommendation-icon"><CheckCircle2/></div><div><p>LOWEST-COST FEASIBLE OPTION</p><h3>{recommendation.recommendation?.name||'No single option covers the requirement'}</h3><span>{recommendation.explanation}</span></div></div>}<div className="funding-grid">{options.map(o=><section className="panel funding-card" key={o.id}><div className="funding-head"><h3>{o.name}</h3><Status status={o.coversGap?'Feasible':'Insufficient'}/></div><dl><div><dt>Available amount</dt><dd>₹{(o.available_amount/10000000).toFixed(1)} Cr</dd></div><div><dt>Estimated cost</dt><dd>₹{o.estimated_cost.toLocaleString('en-IN')}</dd></div><div><dt>Available by</dt><dd>{o.available_by}</dd></div><div><dt>Collateral</dt><dd>{o.collateral}</dd></div></dl></section>)}</div></>;
}

function Alerts({token}:{token:string}) {
  const [alerts,setAlerts]=useState<any[]>([]);
  async function load(){setAlerts(await api('/api/bank/alerts',token))}
  useEffect(()=>{const refresh=()=>load().catch(()=>{});refresh();window.addEventListener('liquidflow:refresh',refresh);return ()=>window.removeEventListener('liquidflow:refresh',refresh)},[token]);
  return <><PageTitle eyebrow="INTELLIGENCE ALERTS" title="Early warnings" subtitle="Liquidity and operational risk notifications"/><div className="alert-list">{alerts.map(a=><article className="panel alert-card" key={a.id}><div className={`alert-severity ${a.severity.toLowerCase()}`}><AlertTriangle/></div><div><div className="alert-head"><h3>{a.category}</h3><Status status={a.severity}/></div><p>{a.description}</p><span>Recommended action: {a.recommended_action}</span></div><button className="secondary" onClick={async()=>{await api(`/api/bank/alerts/${a.id}/resolve`,token,{method:'POST'});load();}}>Resolve</button></article>)}</div></>;
}

function Audit({token}:{token:string}) {
  const [logs,setLogs]=useState<any[]>([]);
  useEffect(()=>{api('/api/bank/audit',token).then(setLogs)},[token]);
  return <><PageTitle eyebrow="ACCOUNTABILITY" title="Audit log" subtitle="Immutable operational activity"/><div className="table-panel panel"><table><thead><tr><th>Time</th><th>Action</th><th>Entity</th><th>Details</th></tr></thead><tbody>{logs.map(l=><tr key={l.id}><td>{new Date(l.created_at).toLocaleString()}</td><td><strong>{l.action}</strong></td><td>{l.entity_type} • {l.entity_id}</td><td>{l.details}</td></tr>)}</tbody></table>{!logs.length&&<EmptyState icon={<ShieldCheck/>} title="No audit entries" text="Bank operations will appear here."/>}</div></>;
}

function PlatformView({token}:{token:string}) {
  const [summary,setSummary]=useState<any>(null);
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  useEffect(()=>{const refresh=()=>api('/api/platform/summary',token).then(setSummary);refresh();window.addEventListener('liquidflow:refresh',refresh);return ()=>window.removeEventListener('liquidflow:refresh',refresh)},[token]);
  async function reset(){
    if(!confirm('Reset all LIQUIDFLOW demo data? Current demo requests and transfer activity will be deleted.'))return;
    setBusy(true);
    try{const result=await api('/api/platform/reset-demo-data',token,{method:'POST'});setMessage(result.message);}
    catch(error:any){setMessage(error.message)}
    finally{setBusy(false)}
  }
  return <><PageTitle eyebrow="PLATFORM CONTROL" title="System overview" subtitle="LIQUIDFLOW simulation environment"/><section className="metric-grid"><Metric label="Participating banks" value={String(summary?.banks??'—')} detail="Simulated bank adapters" icon={<Landmark/>} tone="blue"/><Metric label="Branches / accounts" value={`${summary?.branches??'—'} / ${summary?.accounts??'—'}`} detail={`${summary?.customers??'—'} fictional customers`} icon={<Building2/>} tone="green"/><Metric label="Cash fleet" value={`${summary?.vans??'—'} vans`} detail={`${summary?.drivers??'—'} demo drivers`} icon={<Truck/>} tone="violet"/><Metric label="Open operations" value={String(summary?.pendingRequests??'—')} detail={`${summary?.transfers??'—'} active transfers`} icon={<ShieldCheck/>} tone="amber"/></section><section className="panel reset-panel"><div><p className="eyebrow">DEMO DATA MANAGEMENT</p><h3>Reset demonstration environment</h3><span>Restore the seeded banks, branches, accounts, requests, fleet, and historical baseline data.</span>{message&&<p className="form-hint">{message}</p>}</div><button className="secondary danger-button" disabled={busy} onClick={reset}>{busy?'Resetting...':'Reset demo data'}<RefreshCw size={15}/></button></section></>;
}

function Status({status}:{status:string}) {
  const cls=status.toLowerCase().replace(/\s+/g,'-');
  return <span className={`status-chip ${cls}`}><i/>{status}</span>;
}
function EmptyState({icon,title,text}:{icon:React.ReactNode;title:string;text:string}) {
  return <div className="empty-state"><div>{icon}</div><h3>{title}</h3><p>{text}</p></div>;
}

export default App;
