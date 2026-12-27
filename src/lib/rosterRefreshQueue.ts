/** One running directory read plus at most one latest trailing read. Calling code
 * must invalidate its generation synchronously when requesting newer data. */
export function createRosterRefreshQueue() {
  let running=false;
  let queued: (()=>Promise<void>) | null=null;
  return {
    async run(task:()=>Promise<void>) {
      if(running){queued=task;return;}
      running=true;
      try {
        let current: (()=>Promise<void>) | null=task;
        while(current){
          queued=null;
          await current();
          current=queued;
        }
      } finally {running=false;}
    },
    cancel(){queued=null;},
  };
}

/** Only a fresh, unambiguous matching roster/profile identity may publish fee state. */
export function verifiedRosterFeeIdentity(entries: readonly {id:string;profile_id?:string|null;role:string;directory_conflict?:boolean}[], profiles: readonly {id:string;role:string}[]): Map<string,string> {
  const students=new Set(profiles.filter(p=>p.role==='student').map(p=>p.id));
  const counts=new Map<string,number>();
  for(const entry of entries)if(entry.profile_id)counts.set(entry.profile_id,(counts.get(entry.profile_id)||0)+1);
  const result=new Map<string,string>();
  for(const entry of entries)if(entry.role==='student'&&entry.profile_id&&students.has(entry.profile_id)&&!entry.directory_conflict&&counts.get(entry.profile_id)===1)result.set(entry.id,entry.profile_id);
  return result;
}

/** Wait only for identity plus fee data, not unrelated directory queries; stale
 * generations are discarded even if both requests eventually succeed. */
export async function publishRosterFeeSnapshot<I,F>(identity:Promise<I>,fees:Promise<F>,isCurrent:()=>boolean,publish:(identity:I,fees:F)=>void):Promise<void>{
  const [verifiedIdentity,verifiedFees]=await Promise.all([identity,fees]);
  if(isCurrent())publish(verifiedIdentity,verifiedFees);
}
