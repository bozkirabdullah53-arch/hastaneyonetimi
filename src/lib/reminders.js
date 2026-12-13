const localDay = new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Istanbul',year:'numeric',month:'2-digit',day:'2-digit'})

export function remindersFor(tasks,role,now=Date.now()){
  const today=localDay.format(now)
  const tomorrow=localDay.format(Number(now)+86400000)
  const manager=['owner','hospital_director'].includes(role)
  const groups=[['Geciken',[]],['Bugün bitiyor',[]],['Yarın bitiyor',[]]]
  const unique=new Map()
  for(const t of tasks){
    if(!t.id||(!manager&&!t.mine&&!t.authored))continue
    if(!unique.has(t.id)||t.version>=unique.get(t.id).version)unique.set(t.id,t)
  }
  for(const t of unique.values()){
    if(!t.due||['done','cancelled'].includes(t.status))continue
    const index=t.overdue?0:t.due===today?1:t.due===tomorrow?2:-1
    if(index>=0)groups[index][1].push(t)
  }
  const rank={urgent:0,high:1,normal:2,low:3}
  for(const [,items] of groups)items.sort((a,b)=>a.due.localeCompare(b.due)||(rank[a.priority]??4)-(rank[b.priority]??4))
  return groups.filter(([,items])=>items.length)
}
