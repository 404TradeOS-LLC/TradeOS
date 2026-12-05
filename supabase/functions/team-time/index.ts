// Source-controlled candidate derived from deployed staging Edge Function v6.
// The new bounded pagination is NOT deployed; verify against live v6 before release.
// The service-role key bypasses PostgreSQL RLS; all user/org/job checks in this
// function are therefore mandatory. Do NOT deploy to production by copying
// this file without an independent security, secrets, and CI review.
// TradeOS Team & Time staging API. All access is scoped to the authenticated
// Supabase user, active organization membership, and server-side job assignment.
const ORIGINS=new Set(['https://tradeos-dashboard-preview.showb201.chatgpt.site','http://localhost:5173','http://localhost:4173','http://127.0.0.1:4173'])
const SUPERVISORS=new Set(['owner','admin','manager','dispatcher'])
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const validId=(value:unknown):value is string=>typeof value==='string'&&UUID.test(value)
const now=()=>new Date().toISOString()
const value=(input:unknown,max=500)=>typeof input==='string'?input.trim().slice(0,max):''
function cors(req:Request){const origin=req.headers.get('origin')||'';return {'Access-Control-Allow-Origin':ORIGINS.has(origin)?origin:'https://tradeos-dashboard-preview.showb201.chatgpt.site','Access-Control-Allow-Headers':'apikey, authorization, content-type','Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Max-Age':'600','Vary':'Origin'}}
function reply(req:Request,data:unknown,status=200){return Response.json(data,{status,headers:{...cors(req),'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}})}
class HttpError extends Error{status:number;constructor(status:number,message:string){super(message);this.status=status}}
function key(kind:'secret'|'publishable'){
 const modern=Deno.env.get(kind==='secret'?'SUPABASE_SECRET_KEYS':'SUPABASE_PUBLISHABLE_KEYS')
 if(modern){
  const parsed=JSON.parse(modern)
  // Supabase supplies a name -> key-value map (e.g. {"default":"sb_secret_..."}); use the value directly.
  const candidate=parsed&&typeof parsed==='object'&&!Array.isArray(parsed)?(parsed.default||Object.values(parsed)[0]):undefined
  if(typeof candidate==='string'&&candidate)return candidate
 }
 const legacy=Deno.env.get(kind==='secret'?'SUPABASE_SERVICE_ROLE_KEY':'SUPABASE_ANON_KEY')
 if(!legacy)throw new Error(`Supabase ${kind} key is not configured`)
 return legacy
}
function url(table:string,params:Record<string,string>){const u=new URL(`/rest/v1/${table}`,Deno.env.get('SUPABASE_URL'));for(const [k,v] of Object.entries(params))u.searchParams.set(k,v);return u}
async function db(table:string,params:Record<string,string>={},method='GET',payload?:unknown){
 const response=await fetch(url(table,params),{method,headers:{apikey:key('secret'),'Content-Type':'application/json',...(method==='GET'?{}:{Prefer:method==='POST'&&params.on_conflict?'resolution=merge-duplicates,return=representation':'return=representation'})},body:payload===undefined?undefined:JSON.stringify(payload)})
 if(!response.ok){const body=await response.json().catch(()=>({}));if(response.status===409||body.code==='23505'||body.code==='23P01')throw new HttpError(409,'This time record changed. Refresh and try again.');throw new HttpError(500,'The time service could not save this change.')}
 return response.status===204?[]:await response.json()
}
// Pagination is scoped by the already-verified organization and user filters.
// Never truncate approvals/exports to an arbitrary first page. Fail explicitly
// at a hard resource limit instead of returning a misleading partial result.
async function allRows<T>(table:string,params:Record<string,string>,maxRows=10000):Promise<T[]>{ 
 const pageSize=200
 const all:T[]=[]
 for(let offset=0;offset<=maxRows;offset+=pageSize){
  const page=await db(table,{...params,limit:String(pageSize),offset:String(offset)}) as T[]
  if(!Array.isArray(page))throw new HttpError(503,'Team & Time could not load the complete records.')
  all.push(...page)
  if(all.length>maxRows)throw new HttpError(503,'Too many time records to display or export. Narrow this workspace before continuing.')
  if(page.length<pageSize)return all
 }
 throw new HttpError(503,'Team & Time did not finish loading records. No partial export was returned.')
}
async function actor(req:Request){
 const token=req.headers.get('authorization')||''
 if(!/^Bearer\s+\S+$/.test(token))throw new HttpError(401,'Sign in to record time.')
 const response=await fetch(`${Deno.env.get('SUPABASE_URL')}/auth/v1/user`,{headers:{apikey:key('publishable'),Authorization:token}})
 if(!response.ok)throw new HttpError(401,'Your session has expired. Sign in again.')
 const auth=await response.json()
 if(!validId(auth.id))throw new HttpError(401,'A valid worker session is required.')
 const users=await db('users',{select:'id,full_name',auth_subject:`eq.${auth.id}`,is_active:'eq.true',limit:'1'})
 if(!users[0])throw new HttpError(403,'Your account is not active in TradeOS.')
 return users[0]
}
async function context(user:{id:string},orgId:unknown){
 const memberships=await db('organization_memberships',{select:'org_id,role',user_id:`eq.${user.id}`,status:'eq.active',limit:'50'})
 if(!memberships.length)throw new HttpError(403,'Your account is not on an active team.')
 if(!validId(orgId))return {memberships,selected:null}
 const selected=memberships.find((m:{org_id:string})=>m.org_id===orgId)
 if(!selected)throw new HttpError(403,'This organization is not available to your account.')
 return {memberships,selected}
}
async function shiftInOrg(id:unknown,orgId:string){
 if(!validId(id))throw new HttpError(400,'Select a valid time entry.')
 const rows=await db('team_time_shifts',{select:'*',id:`eq.${id}`,org_id:`eq.${orgId}`,limit:'1'})
 if(!rows[0])throw new HttpError(404,'That time entry is no longer available.')
 return rows[0]
}
async function profile(orgId:string,userId:string){
 const rows=await db('team_time_profiles',{select:'org_id,user_id,worker_type,subcontractor_id,active',org_id:`eq.${orgId}`,user_id:`eq.${userId}`,limit:'1'})
 if(!rows[0]?.active)throw new HttpError(403,'Your worker profile needs to be set up before clocking in.')
 return rows[0]
}
async function authorizedJob(orgId:string,userId:string,jobId:unknown){
 if(!validId(jobId))throw new HttpError(400,'Select a job assigned to you.')
 const [job]=await db('jobs',{select:'id,org_id,title,scheduled_start,scheduled_end',id:`eq.${jobId}`,org_id:`eq.${orgId}`,archived_at:'is.null',limit:'1'})
 const [assignment]=await db('job_assignments',{select:'id',org_id:`eq.${orgId}`,job_id:`eq.${jobId}`,user_id:`eq.${userId}`,removed_at:'is.null',declined_at:'is.null',limit:'1'})
 if(!job||!assignment)throw new HttpError(403,'This job is not assigned to your account.')
 return job
}
async function bootstrap(req:Request,user:{id:string,full_name:string},orgId:unknown){
 const {memberships,selected}=await context(user,orgId)
 if(!selected&&memberships.length===1)return bootstrap(req,user,memberships[0].org_id)
 const organizationIds=memberships.map((m:{org_id:string})=>m.org_id).filter(validId)
 const organizationNames=await db('organizations',{select:'id,name',id:`in.(${organizationIds.join(',')})`,limit:'50'})
 const organizations=memberships.map((m:{org_id:string,role:string})=>({id:m.org_id,name:organizationNames.find((o:{id:string})=>o.id===m.org_id)?.name||'Company',role:m.role}))
 if(!selected)return reply(req,{organizations,selectOrganization:true})
 const org=selected.org_id,supervisor=SUPERVISORS.has(selected.role)
 const ownProfile=(await db('team_time_profiles',{select:'user_id,worker_type,active',org_id:`eq.${org}`,user_id:`eq.${user.id}`,limit:'1'}))[0]||null
 const assignments=await allRows<{job_id:string}>('job_assignments',{select:'job_id',org_id:`eq.${org}`,user_id:`eq.${user.id}`,removed_at:'is.null',declined_at:'is.null',order:'id.asc'})
 const shifts=await allRows<{job_id:string}>('team_time_shifts',{select:'id,org_id,worker_user_id,worker_type,job_id,started_at,ended_at,break_started_at,break_minutes,note,status,corrected_at,correction_reason,reviewed_at,reviewed_by_id,updated_at',org_id:`eq.${org}`,...(supervisor?{}:{worker_user_id:`eq.${user.id}`}),order:'started_at.desc,id.desc'})
 const jobIds=[...new Set([...assignments.map((a:{job_id:string})=>a.job_id),...shifts.map((s:{job_id:string})=>s.job_id)])].filter(validId)
 const jobs:unknown[]=[]
 for(let i=0;i<jobIds.length;i+=100){
  const chunk=jobIds.slice(i,i+100)
  jobs.push(...await allRows('jobs',{select:'id,title,scheduled_start,scheduled_end',org_id:`eq.${org}`,id:`in.(${chunk.join(',')})`,archived_at:'is.null',order:'id.asc'}))
 }
 let workers:{id:string,name:string,role:string|undefined,workerType:string|null,active:boolean}[]=[]
 if(supervisor){
  const rosterMemberships=await allRows<{user_id:string,role:string}>('organization_memberships',{select:'user_id,role',org_id:`eq.${org}`,status:'eq.active',order:'user_id.asc'})
  const ids=rosterMemberships.map((m:{user_id:string})=>m.user_id).filter(validId)
  const names:{id:string,full_name:string}[]=[]
  for(let i=0;i<ids.length;i+=100){
   const chunk=ids.slice(i,i+100)
   names.push(...await allRows<{id:string,full_name:string}>('users',{select:'id,full_name',id:`in.(${chunk.join(',')})`,is_active:'eq.true',order:'id.asc'}))
  }
  const profiles=await allRows<{user_id:string,worker_type:string,active:boolean}>('team_time_profiles',{select:'user_id,worker_type,active',org_id:`eq.${org}`,order:'user_id.asc'})
  workers=names.map((n:{id:string,full_name:string})=>({id:n.id,name:n.full_name,role:rosterMemberships.find((m:{user_id:string})=>m.user_id===n.id)?.role,workerType:profiles.find((p:{user_id:string})=>p.user_id===n.id)?.worker_type||null,active:profiles.find((p:{user_id:string})=>p.user_id===n.id)?.active??false}))
 }
 return reply(req,{orgId:org,role:selected.role,user:{id:user.id,name:user.full_name},workerType:ownProfile?.active?ownProfile.worker_type:null,supervisor,jobs,assignedJobIds:assignments.map((a:{job_id:string})=>a.job_id),shifts,workers,organizations})
}
const LOCATION_STAGING_HOST = "qfbgdkbamfaasmtjfyru.supabase.co";
const LOCATION_ACTIONS = new Set(["location_start", "location_update", "location_stop", "location_list"]);
const LOCATION_TTL_MS = 10 * 60_000;
const LOCATION_INTERVAL_MS = 30_000;
const LOCATION_LIST_LIMIT = 200;

type LiveLocation = {
  shift_id: string; latitude: number; longitude: number; accuracy_meters: number; seen_at: string;
  shift: { org_id: string; worker_user_id: string; job_id: string };
};

async function liveLocations(req: Request, orgId: string) {
  // The crew list is a live display, not an export: fetch one bounded page
  // and say so when more fresh points exist. The shared allRows helper
  // fails the whole request once its hard limit is crossed, which would
  // leave supervisors with no positions at all once a 201st point appears.
  const page = await db("team_time_live_locations", {
    select: "shift_id,latitude,longitude,accuracy_meters,seen_at,shift:team_time_shifts!inner(org_id,worker_user_id,job_id)",
    "shift.org_id": `eq.${orgId}`, "shift.status": "eq.open", "shift.ended_at": "is.null",
    seen_at: `gte.${new Date(Date.now() - LOCATION_TTL_MS).toISOString()}`, order: "shift_id.asc",
    limit: String(LOCATION_LIST_LIMIT + 1),
  }) as LiveLocation[];
  if (!Array.isArray(page)) throw new HttpError(503, "Team & Time could not load the complete records.");
  const truncated = page.length > LOCATION_LIST_LIMIT;
  const locations = truncated ? page.slice(0, LOCATION_LIST_LIMIT) : page;
  if (!locations.length) return reply(req, { locations: [], truncated: false, serverNow: now() });
  const workerIds = [...new Set(locations.map(({ shift }) => shift.worker_user_id))].filter(validId);
  const jobIds = [...new Set(locations.map(({ shift }) => shift.job_id))].filter(validId);
  const [members, users, jobs] = await Promise.all([
    allRows<{ user_id: string }>("organization_memberships", { select: "user_id", org_id: `eq.${orgId}`, status: "eq.active", user_id: `in.(${workerIds.join(",")})`, order: "user_id.asc" }),
    allRows<{ id: string; full_name: string }>("users", { select: "id,full_name", is_active: "eq.true", id: `in.(${workerIds.join(",")})`, order: "id.asc" }),
    allRows<{ id: string; title: string }>("jobs", { select: "id,title", org_id: `eq.${orgId}`, archived_at: "is.null", id: `in.(${jobIds.join(",")})`, order: "id.asc" }),
  ]);
  const active = new Set(members.map((member) => member.user_id));
  const names = new Map(users.map((user) => [user.id, user.full_name]));
  const titles = new Map(jobs.map((job) => [job.id, job.title]));
  return reply(req, { locations: locations.flatMap((location) => {
    const { shift, shift_id, latitude, longitude, accuracy_meters, seen_at } = location;
    const name = names.get(shift.worker_user_id), job = titles.get(shift.job_id);
    if (shift.org_id !== orgId || !active.has(shift.worker_user_id) || !name || !job) return [];
    return [{ shiftId: shift_id, name, job, latitude, longitude, accuracyMeters: accuracy_meters, seenAt: seen_at }];
  }), truncated, serverNow: now() });
}

async function handleLocation(req: Request, body: Record<string, unknown>, orgId: string, userId: string, supervisor: boolean) {
  if (new URL(Deno.env.get("SUPABASE_URL") ?? "").hostname !== LOCATION_STAGING_HOST) {
    throw new HttpError(404, "Crew location is available in staging only.");
  }
  if (body.action === "location_list") {
    if (!supervisor) throw new HttpError(403, "Only team supervisors can see live crew locations.");
    return liveLocations(req, orgId);
  }
  if (!validId(body.shareId)) throw new HttpError(400, "Start a valid location share.");
  const shift = await shiftInOrg(body.shiftId, orgId);
  if (shift.worker_user_id !== userId) throw new HttpError(403, "You can share location only for your own shift.");
  const filter = { shift_id: `eq.${shift.id}`, share_id: `eq.${body.shareId}` };
  if (body.action === "location_stop") {
    await db("rpc/stop_team_time_location", {}, "POST", { target_shift: shift.id, target_share: body.shareId });
    return reply(req, { sharing: false });
  }
  if (shift.ended_at || shift.status !== "open") throw new HttpError(409, "Clock in before sharing location.");
  const { latitude, longitude, accuracyMeters } = body;
  if (typeof latitude !== "number" || !Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
      typeof longitude !== "number" || !Number.isFinite(longitude) || Math.abs(longitude) > 180 ||
      typeof accuracyMeters !== "number" || !Number.isFinite(accuracyMeters) || accuracyMeters < 0 || accuracyMeters > 1000) {
    throw new HttpError(400, "Wait for a usable device location.");
  }
  await authorizedJob(orgId, userId, shift.job_id);
  const point = { latitude, longitude, accuracy_meters: accuracyMeters, seen_at: now() };
  if (body.action === "location_start") {
    const started = await db("team_time_live_locations", { on_conflict: "shift_id", select: "shift_id" }, "POST", {
      ...point, shift_id: shift.id, share_id: body.shareId,
    });
    if (!started.length) throw new HttpError(409, "This location share was stopped.");
  } else {
    // An existing share and a server-measured interval are both required.
    const updated = await db("team_time_live_locations", {
      ...filter, seen_at: `lte.${new Date(Date.now() - LOCATION_INTERVAL_MS).toISOString()}`, select: "shift_id",
    }, "PATCH", point);
    if (!updated.length) throw new HttpError(409, "Location share changed or was updated recently.");
  }
  return reply(req, { sharing: true, seenAt: point.seen_at });
}

async function mutate(req:Request,body:Record<string,unknown>,user:{id:string}){
 const action=body.action
 const {selected}=await context(user,body.orgId)
 if(!selected)throw new HttpError(400,'Select an organization first.')
 const org=selected.org_id,supervisor=SUPERVISORS.has(selected.role),at=now()
 if (LOCATION_ACTIONS.has(String(action))) return handleLocation(req, body, org, user.id, supervisor)
 if(action==='configure_profile'){
  if(!supervisor)throw new HttpError(403,'Only a team manager can set worker types.')
  const workerId=body.workerId,type=body.workerType,subId=body.subcontractorId
  if(!validId(workerId)||!['employee','subcontractor'].includes(String(type)))throw new HttpError(400,'Choose a team member and worker type.')
  const [member]=await db('organization_memberships',{select:'id',org_id:`eq.${org}`,user_id:`eq.${workerId}`,status:'eq.active',limit:'1'})
  if(!member)throw new HttpError(403,'This person is not on your team.')
  if(subId!==null&&subId!==undefined){if(type!=='subcontractor'||!validId(subId))throw new HttpError(400,'Choose a valid subcontractor.');const [sub]=await db('subcontractors',{select:'id',id:`eq.${subId}`,org_id:`eq.${org}`,limit:'1'});if(!sub)throw new HttpError(403,'That subcontractor is not in this organization.')}
  const [saved]=await db('team_time_profiles',{on_conflict:'org_id,user_id'},'POST',{org_id:org,user_id:workerId,worker_type:type,subcontractor_id:type==='subcontractor'?(subId||null):null,active:true,updated_at:at})
  return reply(req,{profile:saved})
 }
 if(action==='clock_in'){
  const worker=await profile(org,user.id)
  const job=await authorizedJob(org,user.id,body.jobId)
  const [shift]=await db('team_time_shifts',{},'POST',{org_id:org,worker_user_id:user.id,worker_type:worker.worker_type,job_id:job.id,started_at:at,status:'open',last_actor_id:user.id,last_action:'clock_in'})
  return reply(req,{shift},201)
 }
 if(['break_start','break_end','clock_out'].includes(String(action))){
  const shift=await shiftInOrg(body.shiftId,org)
  if(shift.worker_user_id!==user.id)throw new HttpError(403,'You can only change your own open shift.')
  if(shift.ended_at)throw new HttpError(409,'This shift has already ended.')
  const filters:Record<string,string>={id:`eq.${shift.id}`,org_id:`eq.${org}`,worker_user_id:`eq.${user.id}`,ended_at:'is.null',status:'eq.open'}
  let changes:Record<string,unknown>={last_actor_id:user.id,last_action:action,updated_at:at}
  if(action==='break_start'){
   if(shift.break_started_at)throw new HttpError(409,'A break is already running.')
   changes={...changes,break_started_at:at}
   filters['break_started_at']='is.null'
  }else if(action==='break_end'){
   if(!shift.break_started_at)throw new HttpError(409,'No break is running.')
   changes={...changes,break_started_at:null,break_minutes:shift.break_minutes+Math.max(0,Math.round((Date.parse(at)-Date.parse(shift.break_started_at))/60000))}
   filters['break_started_at']=`eq.${shift.break_started_at}`
  }else{
   const extra=shift.break_started_at?Math.max(0,Math.round((Date.parse(at)-Date.parse(shift.break_started_at))/60000)):0
   changes={...changes,ended_at:at,break_started_at:null,break_minutes:shift.break_minutes+extra,note:value(body.note),status:'pending'}
   filters['break_started_at']=shift.break_started_at?`eq.${shift.break_started_at}`:'is.null'
  }
  const rows=await db('team_time_shifts',{...filters,select:'*'},'PATCH',changes)
  if(rows.length!==1)throw new HttpError(409,'This shift changed. Refresh and try again.')
  return reply(req,{shift:rows[0]})
 }
 if(action==='correct'||action==='approve'||action==='reopen'){
  if(!supervisor)throw new HttpError(403,'Only a team manager can review time.')
  const shift=await shiftInOrg(body.shiftId,org)
  if(!shift.ended_at)throw new HttpError(409,'Clock out before reviewing a shift.')
  let changes:Record<string,unknown>={last_actor_id:user.id,last_action:action,updated_at:at}
  if(action==='correct'){
   const reason=value(body.reason),start=Date.parse(String(body.startedAt)),end=Date.parse(String(body.endedAt)),breakMinutes=Number(body.breakMinutes)
   if(!reason||!Number.isFinite(start)||!Number.isFinite(end)||end<=start||end-start>24*3600000||!Number.isInteger(breakMinutes)||breakMinutes<0||breakMinutes*60000>=end-start)throw new HttpError(400,'Enter valid shift times, break minutes, and a correction reason.')
   changes={...changes,started_at:new Date(start).toISOString(),ended_at:new Date(end).toISOString(),break_minutes:breakMinutes,break_started_at:null,status:'pending',corrected_at:at,correction_reason:reason,reviewed_at:null,reviewed_by_id:null}
  }else{
   const expected=action==='approve'?'pending':'approved'
   if(shift.status!==expected)throw new HttpError(409,'This shift has already changed review state.')
   changes={...changes,status:action==='approve'?'approved':'pending',reviewed_at:action==='approve'?at:null,reviewed_by_id:action==='approve'?user.id:null}
  }
  const rows=await db('team_time_shifts',{id:`eq.${shift.id}`,org_id:`eq.${org}`,status:`eq.${shift.status}`,updated_at:`eq.${shift.updated_at}`,select:'*'},'PATCH',changes)
  if(rows.length!==1)throw new HttpError(409,'This shift changed. Refresh and try again.')
  return reply(req,{shift:rows[0]})
 }
 throw new HttpError(400,'This time action is not available.')
}
Deno.serve(async(req:Request)=>{
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors(req)})
 if(req.method!=='POST')return reply(req,{error:'Use POST.'},405)
 try{
  const body=await req.json().catch(()=>null)
  if(!body||typeof body!=='object'||Array.isArray(body))throw new HttpError(400,'Send a valid time request.')
  const user=await actor(req)
  return body.action==='bootstrap'?await bootstrap(req,user,body.orgId):await mutate(req,body,user)
 }catch(error){const status=error instanceof HttpError?error.status:500;return reply(req,{error:status===500?'The time service is unavailable. Try again later.':(error as Error).message},status)}
})
