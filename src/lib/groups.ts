// Grupos na nuvem (Supabase): membros, repertórios compartilhados, agenda com escala, presença nos
// ensaios e datas em que cada um não pode. As regras de quem vê e muda o quê ficam no banco
// (supabase/migrations/20261017180000_grupos.sql). A última leitura fica guardada no aparelho para a
// agenda abrir sem internet; mudar precisa de internet.
import { norm } from "./util";
import { create } from "zustand";
import { cleanRange, type VoiceRange } from "./voice";
import { cloud, useAuth, validBirthday, cleanPhone, uploadPhoto, cleanPhotos } from "./cloud";
import { ROLES_MAX } from "./roles";
import { splitGuests, guestUntil, extendedUntil, guestGone } from "./guests";
import { cleanNames, type PaidRow, type RsvpRow, type SkipRow } from "./rsvp";
import { unseenJoins, type JoinNotice } from "./notices";
import { toast } from "../state";
import { t } from "./i18n";
import { cleanLearn, type LearnItem, type LearnFields } from "./learn";
import { soundOnly, withAutoPresence, type GEvent, type RosterRow, type AttendanceRow, type Unavail, type Answer, type Presence, type EventKind, type OutMark } from "./calendar";

// photo: link da foto do grupo (vazio: o app mostra as iniciais do nome). photo_round: marca redonda em vez
// de quadrada (foto e iniciais).
// mine: a pessoa é membro (o admin do app enxerga todos os grupos, mas o Início mostra só os dela).
// stats: os números do card de cada grupo no Início (próximos eventos, repertórios e membros).
export interface Group { id: string; name: string; created_by?: string; members_edit?: boolean; photo?: string; photo_round?: boolean; mine?: boolean; stats?: {events: number; setlists: number; members: number} }
// out_since/out_need: marcado pelo líder como em pausa (desde quando e quantos ensaios faltam).
export interface Member { email: string; is_admin: boolean; role: string; name: string; birthday?: string | null; photo?: string; phone?: string; out_since?: string | null; out_need?: number; active?: boolean; guest_until?: string | null; created_at?: string; voice_low?: number | null; voice_high?: number | null }
// Pessoa de qualquer grupo meu (para os aniversariantes do Início, que somam todos os grupos).
export interface Person { email: string; name: string; birthday: string | null; photo?: string }
export interface GroupSetlist { id: string; group_id: string; source_id: string; name: string; songs: number; code: string; shared_by: string; updated_at: string }

// gone: convidados de um evento que já passou do prazo (fora das listas; o nome ainda aparece no histórico).
interface GroupState {
  groups: Group[]; people: Person[]; gid: string; members: Member[]; gone: Member[]; setlists: GroupSetlist[]; events: GEvent[]; learn: LearnItem[];
  roster: RosterRow[]; attendance: AttendanceRow[]; unavail: Unavail[]; rsvp: RsvpRow[]; skips: SkipRow[]; paid: PaidRow[];
  loading: boolean; error: boolean; loaded: boolean;
}
const EMPTY: GroupState = {groups: [], people: [], gid: "", members: [], gone: [], setlists: [], events: [], learn: [], roster: [], attendance: [], unavail: [], rsvp: [], skips: [], paid: [], loading: false, error: false, loaded: false};
export const useGroups = create<GroupState>(() => ({...EMPTY}));

// ---------- cópia no aparelho ----------
const CACHE = "acordia-groups";
function saveCache(){
  const s = useGroups.getState(), email = useAuth.getState().email; if(!email) return;
  const {loading: _l, error: _e, ...rest} = s;
  try{ localStorage.setItem(CACHE, JSON.stringify({email, ...rest})); }catch(e){ /* sem espaço: só não guarda */ }
}
function loadCache(){
  try{
    const v = JSON.parse(localStorage.getItem(CACHE) || "null");
    if(v && v.email === useAuth.getState().email){ delete v.email; useGroups.setState({learn: [], people: [], rsvp: [], skips: [], paid: [], ...v, loading: false, error: false}); }
  }catch(e){ /* cópia estragada: ignora */ }
}
// Ao sair da conta (ou perder o acesso), a agenda desta pessoa sai do aparelho. Enquanto a sessão
// ainda carrega ao abrir o app, a cópia fica.
useAuth.subscribe(s => {
  if(s.status !== "out" && s.status !== "denied") return;
  try{ localStorage.removeItem(CACHE); }catch(e){ /* sem armazenamento */ }
  useGroups.setState({...EMPTY});
});

export const myEmail = () => useAuth.getState().email;
// Líder de verdade (ou admin do app): liga "Todos podem editar", passa a liderança e tira o líder.
export const amGroupLeader = () => {
  const {admin} = useAuth.getState(), me = myEmail();
  return admin || useGroups.getState().members.some(m => m.email === me && m.is_admin);
};
// Pode editar o grupo: o líder, ou qualquer membro quando o líder liberou ("Todos podem editar"). O banco confere igual.
export const amGroupAdmin = () => {
  const {groups, gid, members} = useGroups.getState();
  return amGroupLeader() || (!!groups.find(x => x.id === gid)?.members_edit && members.some(m => m.email === myEmail()));
};
// Dono do grupo para excluir e trocar a foto: admin do app, ou quem o criou e ainda o lidera (o banco confere do mesmo jeito).
export const ownsGroup = (g?: Group) => !!g && (useAuth.getState().admin || (!!g.created_by && g.created_by === myEmail() && amGroupLeader()));
// Pode mudar músicas e repertórios do grupo? Redesenha quando isso muda.
export function useCanEdit(){ useGroups(s => s.members); useGroups(s => s.groups); useGroups(s => s.gid); useAuth(s => s.admin); useAuth(s => s.email); return amGroupAdmin(); }

// ---------- leitura ----------
// Eventos de até 6 meses atrás (frequência) até 1 ano à frente.
const PAST_DAYS = 183, FUTURE_DAYS = 366;
let loading: Promise<void> | null = null;
// Leituras podem terminar fora de ordem: só a última iniciada grava no estado (senão uma leitura antiga, feita antes de
// uma marcação, desfaz na tela o que acabou de ser salvo).
let seq = 0;
export function loadGroups(gid?: string): Promise<void> {
  if(useAuth.getState().status !== "in") return Promise.resolve();
  if(!useGroups.getState().loaded) loadCache();
  if(loading && !gid) return loading;
  useGroups.setState({loading: true});
  const my = ++seq;
  const p = loading = (async () => {
    try{
      // Banco ainda sem a foto do grupo ou o formato (antes das migrações subirem): lê sem eles.
      const g = await cloud.from("groups").select("id,name,photo,photo_round,created_by,members_edit").order("name")
        .then(r => r.error ? cloud.from("groups").select("id,name,photo,photo_round,created_by").order("name") : r)
        .then(r => r.error ? cloud.from("groups").select("id,name,photo,photo_round").order("name") : r)
        .then(r => r.error ? cloud.from("groups").select("id,name,photo").order("name") : r)
        .then(r => r.error ? cloud.from("groups").select("id,name").order("name") : r);
      if(g.error) throw g.error;
      const groups = g.data as Group[];
      // Os números de cada grupo para os cards do Início (só as colunas de grupo; se falhar, o card fica sem eles).
      const now = new Date().toISOString(), tally = (rows: {group_id: string}[] | null) => {
        const m = new Map<string, number>(); (rows || []).filter(r => !guestGone(r as {guest_until?: string | null})).forEach(r => m.set(r.group_id, (m.get(r.group_id) || 0) + 1)); return m;
      };
      const [cm, cs, ce] = await Promise.all([
        cloud.from("group_members").select("group_id,email,guest_until").then(r => r.error ? cloud.from("group_members").select("group_id,email") : r),
        cloud.from("group_setlists").select("group_id"),
        cloud.from("group_events").select("group_id").gte("starts_at", now),
      ]);
      if(!cm.error && !cs.error && !ce.error){
        const [nm, ns, ne] = [tally(cm.data), tally(cs.data), tally(ce.data)];
      const me = myEmail();
      if(!cm.error) for(const r of cm.data as {group_id: string; email: string}[]) if(r.email === me) groups.find(x => x.id === r.group_id)!.mine = true;
        groups.forEach(x => x.stats = {members: nm.get(x.id) || 0, setlists: ns.get(x.id) || 0, events: ne.get(x.id) || 0});
      }
      const want = gid || useGroups.getState().gid, cur = groups.find(x => x.id === want) ? want : (groups.find(x => x.mine) || groups[0])?.id || "";
      if(!cur){ useGroups.setState({...EMPTY, groups, loaded: true}); saveCache(); return; }
      const from = new Date(Date.now() - PAST_DAYS * 864e5).toISOString(), to = new Date(Date.now() + FUTURE_DAYS * 864e5).toISOString();
      const [mem, people, sets, evs, un, lrn] = await Promise.all([
        // Banco ainda sem o convidado, o ativo/inativo ou a marcação de em pausa (antes da migração subir): lê sem eles.
        cloud.from("group_members").select("email,is_admin,role,out_since,out_need,active,guest_until,created_at").eq("group_id", cur).order("email")
          .then(r => r.error ? cloud.from("group_members").select("email,is_admin,role,out_since,out_need,active,created_at").eq("group_id", cur).order("email") : r)
          .then(r => r.error ? cloud.from("group_members").select("email,is_admin,role,out_since,out_need,created_at").eq("group_id", cur).order("email") : r)
          .then(r => r.error ? cloud.from("group_members").select("email,is_admin,role,created_at").eq("group_id", cur).order("email") : r),
        cloud.rpc("group_people", {gid: cur}),
        cloud.from("group_setlists").select("id,group_id,source_id,name,songs,code,shared_by,updated_at").eq("group_id", cur).order("updated_at", {ascending: false}),
        // Banco ainda sem o link do repertório (antes da migração subir): lê sem ele.
        cloud.from("group_events").select("id,group_id,kind,title,starts_at,call_at,place,place_url,notes,setlist_id,setlist_url,rsvp_until,max_extras,cost_per_person,updated_at").eq("group_id", cur).gte("starts_at", from).lte("starts_at", to).order("starts_at")
          .then(r => r.error ? cloud.from("group_events").select("id,group_id,kind,title,starts_at,call_at,place,notes,setlist_id,setlist_url,rsvp_until,max_extras,updated_at").eq("group_id", cur).gte("starts_at", from).lte("starts_at", to).order("starts_at") : r)
          .then(r => r.error ? cloud.from("group_events").select("id,group_id,kind,title,starts_at,call_at,place,notes,setlist_id,setlist_url,updated_at").eq("group_id", cur).gte("starts_at", from).lte("starts_at", to).order("starts_at") : r)
          .then(r => r.error ? cloud.from("group_events").select("id,group_id,kind,title,starts_at,call_at,place,notes,setlist_id,updated_at").eq("group_id", cur).gte("starts_at", from).lte("starts_at", to).order("starts_at") : r),
        cloud.from("unavailable").select("email,day,note").gte("day", from.slice(0, 10)),
        // Lista "Para aprender". Banco ainda sem a tabela (antes da migração subir): segue sem ela, sem derrubar o resto.
        cloud.from("group_learn").select("id,group_id,title,artist,url,note,suggested_by,created_at").eq("group_id", cur).order("created_at", {ascending: false}),
      ]);
      for(const r of [mem, people, sets, evs, un]) if(r.error) throw r.error;
      const ids = (evs.data as GEvent[]).map(e => e.id);
      let roster: RosterRow[] = [], attendance: AttendanceRow[] = [];
      // Em lotes, para o endereço da consulta não ficar grande demais.
      for(let i = 0; i < ids.length; i += 100){
        const part = ids.slice(i, i + 100);
        // Banco ainda sem a coluna "covered_by": lê a escala na forma antiga.
        const readRoster = async () => {
          const n = await cloud.from("event_roster").select("event_id,email,role,status,reason,cover:covered_by").in("event_id", part);
          return n.error ? cloud.from("event_roster").select("event_id,email,role,status,reason").in("event_id", part) : n;
        };
        // Banco ainda sem o pedido de mudança de presença: lê sem ele.
        const readAtt = async () => {
          const n = await cloud.from("event_attendance").select("event_id,email,status,by_admin,req_status").in("event_id", part);
          return n.error ? cloud.from("event_attendance").select("event_id,email,status,by_admin").in("event_id", part) : n;
        };
        const [r, a] = await Promise.all([readRoster(), readAtt()]);
        if(r.error) throw r.error; if(a.error) throw a.error;
        roster = roster.concat(r.data as RosterRow[]); attendance = attendance.concat(a.data as AttendanceRow[]);
      }
      // Confirmações das confraternizações. Banco ainda sem a tabela (antes da migração subir): segue sem elas.
      let rsvp: RsvpRow[] = [], skips: SkipRow[] = [], paid: PaidRow[] = [];
      const pids = (evs.data as GEvent[]).filter(e => e.kind === "party").map(e => e.id);
      if(pids.length){
        const rr = await cloud.from("event_rsvp").select("event_id,email,going,extras,names:guest_names").in("event_id", pids)
          .then(r => r.error ? cloud.from("event_rsvp").select("event_id,email,going,extras").in("event_id", pids) : r);
        rsvp = rr.error ? useGroups.getState().rsvp.filter(x => pids.includes(x.event_id)) : rr.data as RsvpRow[];
        // Quem o líder tirou da lista de convidados. Banco ainda sem a tabela: todo mundo segue convidado.
        const sk = await cloud.from("event_skip").select("event_id,email").in("event_id", pids);
        skips = sk.error ? useGroups.getState().skips.filter(x => pids.includes(x.event_id)) : sk.data as SkipRow[];
        // Quem já pagou o rateio. Banco ainda sem a tabela: ninguém consta como pago.
        const pd = await cloud.from("event_paid").select("event_id,email,amount").in("event_id", pids)
          .then(r => r.error ? cloud.from("event_paid").select("event_id,email").in("event_id", pids) : r);
        paid = pd.error ? useGroups.getState().paid.filter(x => pids.includes(x.event_id)) : pd.data as PaidRow[];
      }
      // Extensão vocal de cada um (perfil). Banco ainda sem as colunas (antes da migração subir): segue sem ela.
      const emails = (mem.data as {email: string}[]).map(m => m.email);
      const vr = emails.length ? await cloud.from("profiles").select("email,voice_low,voice_high").in("email", emails) : null;
      const voices = new Map(((vr && !vr.error ? vr.data : []) as {email: string; voice_low: number | null; voice_high: number | null}[]).map(v => [v.email, cleanRange(v.voice_low, v.voice_high)]));
      const people_ = new Map((people.data as {email: string; name: string; birthday: string | null; photo?: string; phone?: string}[]).map(p => [p.email, p]));
      const all = (mem.data as Omit<Member, "name">[]).map(m => ({...m, name: people_.get(m.email)?.name || "", birthday: people_.get(m.email)?.birthday || null,
        photo: people_.get(m.email)?.photo || "", phone: people_.get(m.email)?.phone || "", voice_low: voices.get(m.email)?.low ?? null, voice_high: voices.get(m.email)?.high ?? null}));
      const {current: members, gone} = splitGuests(all);
      // Aniversariantes: gente de todos os grupos em que estou (não só o aberto). Falhou: fica só o grupo aberto.
      const others: Person[] = [];
      try{
        const mineIds = groups.filter(x => x.mine && x.id !== cur).map(x => x.id);
        const rs = await Promise.all(mineIds.map(id => cloud.rpc("group_people", {gid: id})));
        for(const r of rs) if(!r.error) others.push(...(r.data as Person[]));
        // Algum grupo falhou: mantém a lista anterior em vez de a pessoa sumir do card até a próxima carga.
        if(rs.some(r => r.error)) others.push(...useGroups.getState().people.filter(p => !others.some(o => o.email === p.email)));
      }catch(e){ others.push(...useGroups.getState().people); }
      if(my !== seq) return;
      // Falhou a leitura da lista: mantém a que já estava na tela (se for deste grupo).
      const learn = lrn.error ? useGroups.getState().learn.filter(x => x.group_id === cur) : lrn.data as LearnItem[];
      useGroups.setState({groups, people: others, gid: cur, members, gone, setlists: sets.data as GroupSetlist[], events: evs.data as GEvent[], learn, roster, attendance: withAutoPresence(evs.data as GEvent[], roster, attendance), rsvp, skips, paid,
        unavail: un.data as Unavail[], loading: false, error: false, loaded: true});
      saveCache();
      announceJoins(cur, groups.find(x => x.id === cur)?.name || "");
    }catch(e){
      if(my === seq) useGroups.setState({loading: false, error: true});
    }finally{ if(my === seq) loading = null; }
  })();
  return p;
}
// Avisa quem entrou no grupo desde a última vez que esta pessoa viu (um aviso fixo, que ela fecha). O "visto"
// fica no aparelho, por pessoa e grupo; falhou ou banco sem a tabela (antes da migração subir): segue sem avisar.
async function announceJoins(gid: string, groupName: string){
  const me = myEmail(); if(!me || !gid) return;
  const key = "acordia-notice-seen:" + me + ":" + gid;
  try{
    const {data, error} = await cloud.from("group_notices").select("email,by_email,created_at").eq("group_id", gid).eq("kind", "joined");
    if(error || !data) return;
    let seen = ""; try{ seen = localStorage.getItem(key) || ""; }catch(e){ /* sem armazenamento */ }
    const mine = useGroups.getState().members.find(m => m.email === me)?.created_at;
    const who = unseenJoins(data as JoinNotice[], me, seen, mine);
    try{ localStorage.setItem(key, new Date().toISOString()); }catch(e){ /* sem espaço: só não guarda */ }
    if(!who.length) return;
    const name = personName(who[0]);
    toast(who.length === 1 ? t("group.joined", {name, group: groupName}) : t("group.joinedMore", {name, n: who.length - 1, group: groupName}), undefined, {sticky: true});
  }catch(e){ /* sem aviso desta vez */ }
}
// Extensão vocal (aba Voz): grava as duas pontas no perfil; o grupo vê em Membros e na escala. Atualiza a cópia
// em memória (perfil e lista de membros) para a tela refletir sem recarregar.
export async function saveVoiceRange(r: VoiceRange){
  const p = useAuth.getState().profile; if(!p) return false;
  const {error} = await cloud.from("profiles").update({voice_low: r.low, voice_high: r.high}).eq("id", p.id);
  if(error) return false;
  useAuth.setState({profile: {...p, voice_low: r.low, voice_high: r.high}});
  useGroups.setState(st => ({members: st.members.map(m => m.email === p.email ? {...m, voice_low: r.low, voice_high: r.high} : m)}));
  return true;
}
// Já existe um grupo com esse nome (sem diferenciar maiúsculas, acentos e espaços)? except: o próprio, ao renomear.
export const groupNameTaken = (name: string, except = "") => !!norm(name) && useGroups.getState().groups.some(x => x.id !== except && norm(x.name) === norm(name));
export function chooseGroup(gid: string){ useGroups.setState({gid}); return loadGroups(gid); }

// Nome para mostrar: o do perfil, senão a parte do e-mail antes do @.
// Extensão vocal de quem está no grupo aberto (vazia se não mediu).
export const voiceOf = (email: string) => { const m = useGroups.getState().members.find(x => x.email === email); return {voice_low: m?.voice_low, voice_high: m?.voice_high}; };
export function personName(email: string){
  const {members, gone, people} = useGroups.getState(), m = members.find(x => x.email === email) || (gone || []).find(x => x.email === email) || (people || []).find(x => x.email === email);
  return m?.name || email.split("@")[0];
}
// Foto: a do perfil; a própria pessoa usa a da sessão (aparece mesmo antes de o grupo recarregar).
export function personPhoto(email: string){
  const me = useAuth.getState();
  if(email === me.email && me.profile) return me.profile.photo || "";
  const {members, gone, people} = useGroups.getState();
  return (members.find(x => x.email === email) || (gone || []).find(x => x.email === email) || (people || []).find(x => x.email === email))?.photo || "";
}

// ---------- mudanças ----------
// Cada uma devolve true quando deu certo e recarrega o grupo.
async function run(fn: () => PromiseLike<{error: unknown}>, reload = true){
  try{
    const {error} = await fn();
    if(error) return false;
    if(reload) await loadGroups(useGroups.getState().gid);
    return true;
  }catch(e){ return false; }
}
// "Todos podem editar" (só o líder; o banco recusa os demais).
export async function setMembersEdit(gid: string, on: boolean){
  const {error} = await cloud.from("groups").update({members_edit: on}).eq("id", gid);
  if(error) return false;
  setGroupPhoto(gid, {members_edit: on}); saveCache();
  return true;
}
export async function createGroup(name: string){
  const {data, error} = await cloud.rpc("create_group", {group_name: name.trim().slice(0, 80)});
  if(error) return false;
  await loadGroups(data as string);
  return true;
}
// Foto do grupo (só admins do app; o banco recusa os demais). Sem foto, o grupo aparece com as iniciais.
const groupFolder = (gid: string) => "groups/" + gid;
const setGroupPhoto = (gid: string, v: Partial<Group>) => useGroups.setState(s => ({groups: s.groups.map(x => x.id === gid ? {...x, ...v} : x)}));
export async function saveGroupPhoto(gid: string, img: Blob, round: boolean){
  // Banco ainda sem o formato (antes da migração subir): salva só a foto, que fica no formato quadrado.
  let shaped = true;
  const photo = await uploadPhoto(groupFolder(gid), img, async url => {
    const r = await cloud.from("groups").update({photo: url, photo_round: round}).eq("id", gid);
    if(!r.error) return r;
    shaped = false;
    return cloud.from("groups").update({photo: url}).eq("id", gid);
  });
  if(photo){ setGroupPhoto(gid, {photo, photo_round: shaped && round}); saveCache(); }
  return !!photo;
}
export async function setGroupRound(gid: string, round: boolean){
  const {error} = await cloud.from("groups").update({photo_round: round}).eq("id", gid);
  if(error) return false;
  setGroupPhoto(gid, {photo_round: round}); saveCache();
  return true;
}
export async function removeGroupPhoto(gid: string){
  const {error} = await cloud.from("groups").update({photo: ""}).eq("id", gid);
  if(error) return false;
  setGroupPhoto(gid, {photo: ""}); saveCache();
  cleanPhotos(groupFolder(gid)).then(() => {}, () => {});
  return true;
}
export const renameGroup =(gid: string, name: string) => run(() => cloud.from("groups").update({name: name.trim().slice(0, 80)}).eq("id", gid));
export async function deleteGroup(gid: string){
  const ok = await run(() => cloud.from("groups").delete().eq("id", gid), false);
  // Excluir outro grupo (pelo card do Início) não troca o grupo aberto.
  if(ok){ if(useGroups.getState().gid === gid) useGroups.setState({gid: ""}); await loadGroups(); }
  return ok;
}
// "unregistered": quem não é admin do app só convida quem já tem acesso (cadastrado por um admin).
export async function addMember(gid: string, email: string, admin: boolean, role: string, name = "", birthday = "", phone = ""): Promise<"ok" | "unregistered" | "fail">{
  let err = "";
  const ok = await run(async () => {
  const base = {gid, member_email: email.trim().toLowerCase(), admin, member_role: role.trim().slice(0, ROLES_MAX)};
  const info = {...base, member_name: name.trim().slice(0, 80), member_birthday: validBirthday(birthday) || null};
  let r = await cloud.rpc("add_group_member", {...info, member_phone: cleanPhone(phone)});
  // Banco ainda sem a versão com celular, ou com nome e data (antes da migração subir): adiciona com o que der.
  if(r.error) r = await cloud.rpc("add_group_member", info);
  r = r.error ? await cloud.rpc("add_group_member", base) : r;
  err = r.error?.message || "";
  return r;
  });
  return ok ? "ok" : /not registered/.test(err) ? "unregistered" : "fail";
}
// Convida alguém só até o evento acabar (starts: as datas do evento, repetido ou não). "unregistered": quem não é
// admin do app só convida quem já está cadastrado em Usuários.
export async function addGuest(gid: string, email: string, role: string, name: string, phone: string, birthday: string, starts: string[]): Promise<"ok" | "unregistered" | "fail">{
  let err = "";
  const ok = await run(async () => {
    const r = await cloud.rpc("add_group_guest", {gid, guest_email: email.trim().toLowerCase(), guest_role: role.trim().slice(0, ROLES_MAX), guest_name: name.trim().slice(0, 80), guest_phone: cleanPhone(phone), guest_birthday: validBirthday(birthday) || null, until: guestUntil(starts)});
    err = r.error?.message || "";
    return r;
  });
  return ok ? "ok" : /not registered/.test(err) ? "unregistered" : "fail";
}
// Convidado vira membro fixo (tira o prazo).
export const makeMember = (gid: string, email: string) => run(() => cloud.from("group_members").update({guest_until: null}).eq("group_id", gid).eq("email", email));
// Passa a liderança (um líder só por grupo): quem era vira membro e a pessoa escolhida vira líder. Banco ainda
// sem set_group_leader (antes da migração subir): faz os dois passos à mão.
export const setGroupLeader = (gid: string, email: string) => run(async () => {
  const r = await cloud.rpc("set_group_leader", {gid, leader_email: email});
  if(!r.error || !/set_group_leader|function/i.test(r.error.message || "")) return r;
  const off = await cloud.from("group_members").update({is_admin: false}).eq("group_id", gid).eq("is_admin", true).neq("email", email);
  return off.error ? off : cloud.from("group_members").update({is_admin: true}).eq("group_id", gid).eq("email", email);
});
export const setMemberAdmin = (gid: string, email: string, admin: boolean) => run(() => cloud.from("group_members").update({is_admin: admin}).eq("group_id", gid).eq("email", email));
export const setMemberRole = (gid: string, email: string, role: string) => email === myEmail() && !amGroupAdmin()
  ? run(() => cloud.rpc("set_my_role", {gid, member_role: role.trim().slice(0, ROLES_MAX)}))
  : run(() => cloud.from("group_members").update({role: role.trim().slice(0, ROLES_MAX)}).eq("group_id", gid).eq("email", email));
// Em pausa pela regra dos ensaios, marcado à mão: conta a volta a partir de agora. need 0 tira a marcação.
export const setMemberOut = (gid: string, email: string, need: number) => run(() => cloud.from("group_members")
  .update(need > 0 ? {out_since: new Date().toISOString(), out_need: need} : {out_since: null}).eq("group_id", gid).eq("email", email));
export const outMark = (m?: Pick<Member, "out_since" | "out_need" | "role">): OutMark | null => m && soundOnly(m.role || "") ? {since: "", need: 0, exempt: true} : m?.out_since ? {since: m.out_since, need: m.out_need || 4} : null;
// Inativo: afastado do grupo, sem sair dele. Não aparece para escalar nem na chamada; o histórico fica.
export const isActive = (m: Pick<Member, "active">) => m.active !== false;
export const setMemberActive = (gid: string, email: string, active: boolean) => run(() => cloud.from("group_members").update({active}).eq("group_id", gid).eq("email", email));
// Lista "Para aprender": qualquer membro sugere; quem sugeriu ou quem edita o grupo muda e apaga (o banco confere).
export const addLearn = (gid: string, f: LearnFields) => { const c = cleanLearn(f); return c ? run(() => cloud.from("group_learn").insert({...c, group_id: gid})) : Promise.resolve(false); };
export const editLearn = (id: string, f: LearnFields) => { const c = cleanLearn(f); return c ? run(() => cloud.from("group_learn").update(c).eq("id", id)) : Promise.resolve(false); };
export const deleteLearn = (id: string) => run(() => cloud.from("group_learn").delete().eq("id", id));
export const removeMember = (gid: string, email: string) => run(() => cloud.from("group_members").delete().eq("group_id", gid).eq("email", email));
// E-mails que estão em algum grupo. O admin do app lê os membros de todos os grupos (is_member vale para ele); a página
// Usuários usa isto para marcar quem está sem grupo. null se falhar: aí ela não marca ninguém.
export async function listGroupedEmails(): Promise<Set<string> | null> {
  const r = await cloud.from("group_members").select("email,guest_until").then(x => x.error ? cloud.from("group_members").select("email") : x);
  return r.error || !r.data ? null : new Set((r.data as {email: string; guest_until?: string | null}[]).filter(x => !guestGone(x)).map(x => x.email));
}


export interface EventInput { kind: EventKind; title: string; starts_at: string; call_at: string | null; place: string; place_url?: string; notes: string; setlist_id: string | null; setlist_url: string; rsvp_until?: string | null; max_extras?: number | null; cost_per_person?: number | null }
export interface RosterInput { email: string; role: string }
// Grava o evento e a escala. Quem continua escalado na mesma função mantém a resposta que já deu.
// dates: com mais de uma, cria um evento igual em cada data (evento repetido).
// Escala ou tira uma pessoa da escala de um evento já salvo, sem mexer nas outras (roles null = tirar).
export const setOnRoster = (eventId: string, email: string, roles: string[] | null) => roles
  ? run(() => cloud.from("event_roster").insert(roles.map(role => ({event_id: eventId, email, role}))))
  : run(() => cloud.from("event_roster").delete().eq("event_id", eventId).eq("email", email));
export async function saveEvent(gid: string, id: string | null, ev: EventInput, roster: RosterInput[], dates?: {starts_at: string; call_at: string | null}[], skipped: string[] = []){
  try{
    const clean = roster.filter(r => r.email).map(r => ({email: r.email, role: r.role.trim().slice(0, 40)}));
    const unique = [...new Map(clean.map(r => [r.email + "|" + r.role, r])).values()];
    const when = id || !dates?.length ? [{starts_at: ev.starts_at, call_at: ev.call_at}] : dates;
    // Convidado escalado para depois do prazo dele: estende (o banco só deixa quem edita o grupo).
    const until = guestUntil(when.map(w => w.starts_at));
    for(const r of unique){
      const m = useGroups.getState().members.find(x => x.email === r.email), to = m && extendedUntil(m.guest_until, until);
      if(to){ const {error} = await cloud.from("group_members").update({guest_until: to}).eq("group_id", gid).eq("email", r.email); if(error) return false; }
    }
    for(const w of when){
      const row = {...ev, ...w, group_id: gid, updated_at: new Date().toISOString()};
      // Prazo e limite só existem na confraternização (banco ainda sem as colunas não pode receber nulos nos outros tipos).
      if(ev.kind !== "party"){ delete row.rsvp_until; delete row.max_extras; }
      // Valor do rateio: banco ainda sem a coluna só recebe quando há valor (sem valor e sem valor antigo, nem manda).
      if(row.cost_per_person == null && (ev.kind !== "party" || !(id && useGroups.getState().events.find(x => x.id === id)?.cost_per_person != null))) delete row.cost_per_person;
      // Banco ainda sem a coluna do link da localização: sem link, grava como antes (com link, falha de verdade).
      if(!row.place_url) delete row.place_url;
      // Banco ainda sem a coluna do link: sem link, grava como antes; com link, falha de verdade (não perde o link em silêncio).
      const {setlist_url: _url, ...old_row} = row;
      let eid = id;
      if(eid){
        let {error} = await cloud.from("group_events").update(row).eq("id", eid);
        if(error && !_url) ({error} = await cloud.from("group_events").update(old_row).eq("id", eid));
        if(error) return false;
      }else{
        let {data, error} = await cloud.from("group_events").insert(row).select("id").single();
        if(error && !_url) ({data, error} = await cloud.from("group_events").insert(old_row).select("id").single());
        if(error) return false; eid = (data as {id: string}).id;
      }
      const old = useGroups.getState().roster.filter(r => r.event_id === eid);
      const keep = new Set(unique.map(r => r.email + "|" + r.role));
      const gone = old.filter(r => !keep.has(r.email + "|" + r.role));
      for(const r of gone){ const {error} = await cloud.from("event_roster").delete().eq("event_id", eid).eq("email", r.email).eq("role", r.role); if(error) return false; }
      // Quem continua na escala mas troca de função mantém a resposta (e quem cobre): só entra "pendente" quem é novo no evento.
      const fresh = unique.filter(r => !old.some(o => o.email === r.email && o.role === r.role)).map(r => {
        const had = old.find(o => o.email === r.email);
        return {event_id: eid, email: r.email, role: r.role, ...(had ? {status: had.status, reason: had.reason, ...(had.cover ? {covered_by: had.cover} : {})} : {})};
      });
      if(fresh.length){ const {error} = await cloud.from("event_roster").insert(fresh); if(error) return false; }
      // Confraternização: troca a lista de dispensados (só mexe na tabela quando algo mudou).
      if(ev.kind === "party"){
        const was = useGroups.getState().skips.filter(s => s.event_id === eid).map(s => s.email);
        const off = was.filter(m => !skipped.includes(m)), add = skipped.filter(m => !was.includes(m));
        if(off.length){ const {error} = await cloud.from("event_skip").delete().eq("event_id", eid).in("email", off); if(error) return false; }
        if(add.length){ const {error} = await cloud.from("event_skip").insert(add.map(email => ({event_id: eid, email}))); if(error) return false; }
      }
    }
    await loadGroups(gid);
    return true;
  }catch(e){ return false; }
}
export const deleteEvent = (id: string) => run(() => cloud.from("group_events").delete().eq("id", id));
export const respond = (eventId: string, answer: Answer, reason = "") => run(() => cloud.rpc("respond_event", {eid: eventId, answer, why: reason}));
// Quem disse "não posso" indica quem cobre a vaga (vazio tira a indicação).
export const setCover = (eventId: string, email: string) => run(() => cloud.rpc("set_event_cover", {eid: eventId, cover: email}));
// A própria pessoa escalada troca as funções dela num evento que ainda não começou (o banco confere as permitidas).
export const setMyRoles = (eventId: string, roles: string[]) => run(() => cloud.rpc("set_my_event_roles", {eid: eventId, new_roles: roles}));
export const checkIn = (eventId: string, on: boolean) => run(() => cloud.rpc("check_in", {eid: eventId, on_: on}));
// A própria presença ou falta (null volta a "sem marcação"). Banco sem a função nova: presente e desfazer ainda
// funcionam pelo check_in; marcar falta só existe com a migração.
export async function setMyAttendance(eventId: string, status: "present" | "absent" | null){
  if(await run(() => cloud.rpc("set_my_attendance", {eid: eventId, st: status || ""}))) return true;
  return status === "absent" ? false : checkIn(eventId, status === "present");
}
// Chamada feita pelo admin; null tira a marcação. Marcar de novo encerra o pedido de mudança que a pessoa tinha feito.
// Banco sem as colunas do pedido: grava sem elas.
export const markAttendance = (eventId: string, email: string, status: Presence | null) => status
  ? run(async () => {
    const row = {event_id: eventId, email, status, by_admin: true, marked_at: new Date().toISOString()};
    const r = await cloud.from("event_attendance").upsert({...row, req_status: null, req_at: null});
    return r.error ? cloud.from("event_attendance").upsert(row) : r;
  })
  : run(() => cloud.from("event_attendance").delete().eq("event_id", eventId).eq("email", email));
// Presença marcada pelo líder: a pessoa não troca direto, pede a mudança (null cancela o pedido).
export const requestAttendanceChange = (eventId: string, status: "present" | "absent" | null) => run(() => cloud.rpc("request_attendance_change", {eid: eventId, st: status || ""}));
// O líder recusa o pedido e a marcação dele fica como está.
export const declineAttendanceChange = (eventId: string, email: string) => run(() => cloud.from("event_attendance").update({req_status: null, req_at: null}).eq("event_id", eventId).eq("email", email));
// Confraternização: marca se vai e os acompanhantes (um nome por item, pode ser vazio). who vazio é a própria pessoa; o líder
// marca por outro membro. Banco ainda sem set_rsvp: a própria pessoa grava só a quantidade, pela função antiga.
export const setRsvp = (eventId: string, who: string, going: boolean, names: string[]) => run(async () => {
  const r = await cloud.rpc("set_rsvp", {eid: eventId, who, going_: going, names: going ? cleanNames(names) : []});
  if(!r.error || who || !/set_rsvp|function/i.test(r.error.message || "")) return r;
  return cloud.rpc("set_my_rsvp", {eid: eventId, going_: going, extras_: going ? cleanNames(names).length : 0});
});
// Líder anota quanto a pessoa pagou do rateio (amount vazio = o valor todo) ou apaga o pagamento (amount false).
// Banco ainda sem a coluna amount: grava só "pagou tudo".
export const setPaid = (eventId: string, email: string, amount: number | null | false) => amount === false
  ? run(() => cloud.from("event_paid").delete().eq("event_id", eventId).eq("email", email))
  : run(async () => {
    const r = await cloud.from("event_paid").upsert({event_id: eventId, email, amount});
    return r.error && amount === null ? cloud.from("event_paid").upsert({event_id: eventId, email}) : r;
  });
export const clearRsvp = (eventId: string, email: string) => run(() => cloud.from("event_rsvp").delete().eq("event_id", eventId).eq("email", email));
export const setUnavailable = (day: string, on: boolean, note = "") => on
  ? run(() => cloud.from("unavailable").upsert({email: myEmail(), day, note: note.slice(0, 120)}))
  : run(() => cloud.from("unavailable").delete().eq("email", myEmail()).eq("day", day));
