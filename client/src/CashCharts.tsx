import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

export default function CashCharts({variant,data}:{variant:'physical'|'projection';data:any[]}) {
  if(variant==='physical') return <ResponsiveContainer width="100%" height={260}>
    <AreaChart data={data}><defs><linearGradient id="cash" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#3567b1" stopOpacity={.25}/><stop offset="95%" stopColor="#3567b1" stopOpacity={0}/></linearGradient></defs>
      <CartesianGrid strokeDasharray="3 3" vertical={false}/><XAxis dataKey="name" hide/><YAxis/><Tooltip formatter={(value:any)=>`₹${Number(value).toLocaleString('en-IN')}`}/>
      <Area type="monotone" dataKey="cash_available" name="Physical cash" stroke="#3567b1" fill="url(#cash)" strokeWidth={3}/>
      <Area type="monotone" dataKey="allocatableCash" name="Allocatable cash" stroke="#35a789" fill="none" strokeWidth={2}/>
    </AreaChart>
  </ResponsiveContainer>;
  return <ResponsiveContainer width="100%" height={260}>
    <AreaChart data={data}><CartesianGrid strokeDasharray="3 3" vertical={false}/><XAxis dataKey="horizon"/><YAxis/><Tooltip formatter={(value:any)=>`₹${Number(value).toLocaleString('en-IN')}`}/>
      <Area type="monotone" dataKey="projectedPhysicalCash" name="Projected physical cash" stroke="#3567b1" fill="#eaf2fc"/>
      <Area type="monotone" dataKey="projectedDemand" name="Expected demand" stroke="#e0a13d" fill="none"/>
    </AreaChart>
  </ResponsiveContainer>;
}
