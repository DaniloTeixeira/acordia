// Início: feito para o que o membro faz sempre. Primeiro o próximo compromisso, com Confirmar / Não posso e
// "Estudar" ali mesmo; para quem lidera, logo depois os eventos que precisam de substituto. Depois a semana com
// as outras escalas, o que estudar e os aniversariantes. Cada coisa aparece num lugar só. O líder vê também
// quantos já confirmaram, quem ainda não respondeu e o "Novo evento"; o admin, os grupos (com "Novo grupo"). As ferramentas e a Biblioteca ficam em "Mais".
import { GoLink } from "../ui/GoLink";
import { useState, type ReactNode } from "react";
import * as store from "../lib/store";
import { t, tn, locale } from "../lib/i18n";
import { useAuth } from "../lib/cloud";
import { dayKey, eventDay, splitEvents, STAY_MS, upcomingBirthdays, birthdayNotice, birthdayKey, needsCover, capFirst, pendingReplies, rehearsalStanding, onLastMiss, onLastComeback, unansweredRehearsals, type GEvent } from "../lib/calendar";
import { useGroups, personName, amGroupAdmin, setMyAttendance, outMark, isActive, type GroupSetlist } from "../lib/groups";
import { useData, openDialog, toast } from "../state";
import { openGroupSetlist } from "./Group";
import { Spin } from "./Account";
import { Icon } from "../ui/Icon";
import { sortRoles } from "../lib/roles";
import { useGroupRefresh, ReplySeg, openGroup, eventTitle, fmt, timeOf, longDay, shortDay, useSquareBadge, relDay, PersonAvatar } from "./Group";
import { SecHead } from "../ui/SecHead";
import { CardSkeleton } from "../ui/Skeleton";
import { LinkCard, IconMark } from "../ui/LinkCard";
import { YouChip } from "../ui/YouChip";
import { GroupCards } from "./Groups";


export function Home(){
  useData();
  useGroupRefresh();
  const g = useGroups(), me = useAuth(s => s.email), profile = useAuth(s => s.profile), admin = useAuth(s => s.admin);
  const group = g.groups.find(x => x.id === g.gid);
  const {upcoming} = splitEvents(g.events);
  // Ensaio só deixa de ser "próximo compromisso" 2 h depois do início (STAY_MS); aí, se falta marcar, vira o card "Você foi ao ensaio?"; senão some daqui.
  const check = pendingRehearsal(me), started = (e: GEvent) => e.kind === "rehearsal" && new Date(e.starts_at).getTime() + STAY_MS <= Date.now();
  const mine = upcoming.filter(e => !started(e) && g.roster.some(r => r.event_id === e.id && r.email === me));
  const leader = amGroupAdmin();
  const rosterOf = (e: GEvent) => g.roster.filter(r => r.event_id === e.id);
  const needs = leader ? upcoming.filter(e => needsCover(rosterOf(e)).length > 0) : [];
  // Para o líder: os próximos eventos com gente que ainda não respondeu (fora os que já pedem substituto).
  const waitingAll = leader ? upcoming.filter(e => !needs.includes(e) && pendingReplies(rosterOf(e)).length > 0) : [];
  const waiting = waitingAll.slice(0, 5);
  // O número do título é de pessoas sem resposta (como o texto de cada evento), não de eventos.
  const waitingPeople = waitingAll.reduce((n, e) => n + pendingReplies(rosterOf(e)).length, 0);
  // O próximo compromisso é a primeira escala da pessoa; sem escala, o próximo evento do grupo (sem resposta).
  const next = mine[0] || upcoming.find(e => !started(e)), rest = mine.slice(1);
  const name = (profile?.name || me.split("@")[0]).split(" ")[0];
  // Aniversariantes de todos os grupos em que estou (sem repetir quem está em mais de um).
  const everyone = [...g.members, ...(g.people || []).filter(p => !g.members.some(m => m.email === p.email))];
  const bdays = group ? upcomingBirthdays(everyone, dayKey(new Date()), 7) : [];
  const study = studyList(next?.setlist_id);
  // Embaixo, Estudo, Grupos e Aniversários em pares, na ordem; um número ímpar deixa o último na linha toda.
  // Com mais de dois grupos o bloco cresce muito e esticaria o vizinho: fica sozinho na linha, antes dos outros.
  const nGroups = g.groups.filter(x => x.mine).length;
  const groupsSolo = nGroups > 2;
  const bottom = [study.length > 0 && "study", group && "groups", group && "birthdays"].filter(Boolean) as string[];
  const paired = groupsSolo ? bottom.filter(k => k !== "groups") : bottom;
  const bottomWide = paired.length % 2 ? paired[paired.length - 1] : "";
  const bottomOrder = groupsSolo ? ["groups", ...paired] : paired;
  const bottomBlock: Record<string, ReactNode> = {
    study: <StudyBlock key="study" list={study} wide={bottomWide === "study"}/>,
    groups: <Groups key="groups" upcoming={upcoming.length} wide={groupsSolo || bottomWide === "groups"}/>,
    birthdays: <Birthdays key="birthdays" list={bdays} wide={bottomWide === "birthdays"}/>};
  // Em cima, na tela larga: próximo compromisso ao lado do que o líder precisa resolver (substituto e respostas),
  // depois a semana na linha toda e, por fim, os blocos de baixo. Um número ímpar de blocos deixa o último na linha toda.
  // Se o próximo compromisso já pede substituto, o aviso vai como chip nele e o evento sai da lista (sem repetir).
  const needsOther = needs.filter(e => e !== next);
  const top = ["next", needsOther.length > 0 && "needs", waiting.length > 0 && "waiting"].filter(Boolean);
  const topWide = top.length % 2 ? top[top.length - 1] : "";
  return <section className="view" id="view-home" data-view="home" aria-labelledby="home-h">
    <div className="view-head"><div><h1 id="home-h">{t("home.hello", {name})}</h1>
      <p className="sub">{fmt({weekday: "long", day: "numeric", month: "long"}).format(new Date())}</p></div></div>
    <div className="home-grid">
    {group && <LastMissNotice/>}
    {group && <BirthdayNotice/>}
    {group && <UnansweredAlert/>}
    {group && check && <RehearsalCheck e={check}/>}
    {group ? <>
      {next ? <NextCard e={next} mine={mine.includes(next)} leader={leader} needSub={needs.includes(next) ? needsCover(rosterOf(next)).length : 0} wide={topWide === "next"}/>
        : <Block id="home-next" className="home-next" wide={topWide === "next"} title={t("home.next")}><div className="empty-state home-empty"><Icon name="calendar"/><span>{t("group.noEvents")}</span></div></Block>}
      {needsOther.length > 0 && <Block id="home-needs" className="home-needs" wide={topWide === "needs"} title={t("home.needsSub")} count={needsOther.length}>
        <ul className="my-next-list">{needsOther.map(e => <EventRow key={e.id} e={e} chip={<span className="event-chips need-end"><span className="chip st-no">{tn("group.needSub", needsCover(rosterOf(e)).length)}</span></span>} extra={<span className="event-chips need-under"><span className="chip st-no">{tn("group.needSub", needsCover(rosterOf(e)).length)}</span></span>}/>)}</ul>
      </Block>}
      {waiting.length > 0 && <Block id="home-waiting" className="home-needs home-waiting" wide={topWide === "waiting"} title={t("home.pendingTitle")} count={waitingPeople} link={{label: t("home.seeAgenda"), run: () => openGroup("agenda")}}>
        <ul className="home-waiting-list">{waiting.map(e => <WaitingItem key={e.id} e={e}/>)}</ul>
      </Block>}
      {/* A semana sempre; embaixo, as outras escalas da pessoa (a primeira já está em destaque). */}
      <Block id="home-scales-block" wide title={t(rest.length ? "home.myScales" : "home.week")} count={rest.length ? mine.length : 0} link={{label: t("home.seeAgenda"), run: () => openGroup("agenda")}}>
        <WeekStrip upcoming={upcoming}/>
        {rest.length > 0 && <ul className="my-next-list home-scales" id="home-scales">{rest.map(e => <ScaleRow key={e.id} e={e} leader={leader}/>)}</ul>}
        {leader && <button type="button" className="btn soft sm home-new-event" id="home-new-event" onClick={() => openDialog("event", {id: null, day: dayKey(new Date())})}><Icon name="plus" sm/> {t("group.newEvent")}</button>}
      </Block>
    </> : <>
      {!g.loaded || g.loading ? <><CardSkeleton wide lines={4}/><CardSkeleton wide/></>
        : <div className="card empty-state wide"><Icon name="users"/><strong>{t("group.none")}</strong><span>{t(admin ? "group.noneAdmin" : "group.noneSub")}</span>
          <button className="btn primary" onClick={() => openDialog("newGroup", {})}><Icon name="plus" sm/> {t("group.create")}</button></div>}
    </>}
      {bottomOrder.map(k => bottomBlock[k])}
    </div>
  </section>;
}

// Bloco do painel: título (com o número e um link "Ver…" opcionais) e o conteúdo embaixo.
// wide: ocupa a linha toda da grade.
// action: um botão no lugar do link (como o "Novo grupo").
function Block({id, className = "", wide, icon, title, count, link, action, children}: {id: string; className?: string; wide?: boolean; icon?: string; title: string; count?: number;
  link?: {label: string; run: () => void}; action?: ReactNode; children: ReactNode}){
  return <section className={"card home-block " + className + (wide ? " wide" : "")} id={id} aria-labelledby={id + "-h"}>
    <div className="home-block-head">
      <SecHead id={id + "-h"}>{icon && <Icon name={icon} sm/>}{title}{!!count && <span className="count-chip">{count}</span>}</SecHead>
      {link && <GoLink onClick={link.run}>{link.label}</GoLink>}
      {action}
    </div>
    {children}
  </section>;
}

// Para o líder: quantos dos escalados já confirmaram, escrito (no toque não há dica).
function Replies({e}: {e: GEvent}){
  const g = useGroups();
  const roster = g.roster.filter(r => r.event_id === e.id), people = [...new Set(roster.map(r => r.email))];
  if(!people.length) return null;
  const yes = people.filter(p => roster.some(r => r.email === p && r.status === "yes")).length;
  return <span className={"home-replies" + (yes === people.length ? " ok" : "")}><Icon name="users" sm/> {t("home.replies", {yes, total: people.length})}</span>;
}

// Uma escala da pessoa numa linha: data, título, hora, funções e a resposta direta embaixo.
function ScaleRow({e, leader}: {e: GEvent; leader: boolean}){
  const g = useGroups(), me = useAuth(s => s.email);
  const roles = sortRoles(g.roster.filter(r => r.event_id === e.id && r.email === me).map(r => r.role).filter(Boolean));
  const d = new Date(e.starts_at), sq = useSquareBadge<HTMLSpanElement>();
  return <li className="home-scale">
    <button type="button" className="home-row" onClick={() => openGroup("agenda", e.id)}>
      <span className="date-badge" ref={sq.badge}><small>{fmt({weekday: "short"}).format(d)}</small><b>{d.getDate()}</b><small>{fmt({month: "short"}).format(d)}</small></span>
      <span className="my-next-what" ref={sq.what}><b>{eventTitle(e)}</b><span className="sub">{timeOf(e.starts_at)} · {relDay(e.starts_at)}</span>
        {roles.length > 0 && <span className="roster-chips">{roles.map(x => <span key={x} className="chip role">{x}</span>)}</span>}
        {leader && <Replies e={e}/>}</span>
    </button>
    <ReplySeg e={e}/>
  </li>;
}

function EventRow({e, chip, extra}: {e: GEvent; chip: ReactNode; extra?: ReactNode}){
  const d = new Date(e.starts_at), sq = useSquareBadge<HTMLSpanElement>();
  return <li><button className="home-row" onClick={() => openGroup("agenda", e.id)}>
    <span className="date-badge" ref={sq.badge}><small>{fmt({weekday: "short"}).format(d)}</small><b>{d.getDate()}</b><small>{fmt({month: "short"}).format(d)}</small></span>
    <span className="my-next-what" ref={sq.what}><b>{eventTitle(e)}</b><span className="sub">{timeOf(e.starts_at)}{e.place && " · " + e.place} · {relDay(e.starts_at)}</span>{extra}</span>
    {chip}</button></li>;
}

// Um evento com gente sem resposta, num bloco que preenche o card: em cima a data, o título e o selo; embaixo
// quem falta (primeiros nomes, em lista de marcadores pequena) e quantos já confirmaram.
function WaitingItem({e}: {e: GEvent}){
  const g = useGroups(), d = new Date(e.starts_at), sq = useSquareBadge<HTMLSpanElement>();
  const roster = g.roster.filter(r => r.event_id === e.id), people = [...new Set(roster.map(r => r.email))];
  const yes = people.filter(p => roster.some(r => r.email === p && r.status === "yes")).length;
  const list = pendingReplies(roster), names = list.map(p => personName(p).split(" ")[0]);
  return <li className="home-waiting-item">
    <button type="button" className="home-row" onClick={() => openGroup("agenda", e.id)}>
      <span className="date-badge" ref={sq.badge}><small>{fmt({weekday: "short"}).format(d)}</small><b>{d.getDate()}</b><small>{fmt({month: "short"}).format(d)}</small></span>
      <span className="my-next-what" ref={sq.what}><b>{eventTitle(e)}</b><span className="sub">{timeOf(e.starts_at)}{e.place && " · " + e.place} · {relDay(e.starts_at)}</span></span>
      <span className="chip st-yes home-waiting-replies"><Icon name="users" sm/> {t("home.replies", {yes, total: people.length})}</span>
    </button>
    <div className="home-waiting-box">
      <span className="home-waiting-count">{tn("home.pending", list.length)}</span>
      <ul className="home-waiting-who">{names.map((n, i) => <li key={i}>{n}</li>)}</ul>
    </div>
  </li>;
}

// Aniversariantes do grupo nos próximos 7 dias (só dia e mês; a idade não aparece). O bloco fica sempre, com um aviso
// quando não há ninguém: a tela não muda de forma e a pessoa fica sabendo que o recurso existe.
function Birthdays({list, wide}: {list: {email: string; in: number; day: number; month: number}[]; wide: boolean}){
  const me = useAuth(s => s.email);
  const when = (n: number) => new Intl.RelativeTimeFormat(locale(), {numeric: "auto"}).format(n, "day");
  return <Block id="home-birthdays" className="home-birthdays" wide={wide} icon="gift" title={t("home.birthdays")}>
    {list.length === 0 ? <div className="empty-state home-empty"><Icon name="gift"/><span>{t("home.noBirthdays")}</span></div>
    : <ul className="birthday-list">{list.map(p => <li key={p.email} className={p.in === 0 ? "today" : ""}>
      <PersonAvatar email={p.email}/>
      <span className="birthday-who"><b>{personName(p.email)}{p.email === me && <YouChip/>}</b>
        <span className="sub">{fmt({day: "numeric", month: "long", timeZone: "UTC"}).format(new Date(Date.UTC(2000, p.month - 1, p.day)))}</span></span>
      <span className={"chip" + (p.in === 0 ? " accent" : "")}>{p.in === 0 ? t("home.birthdayToday") : when(p.in)}</span>
    </li>)}</ul>}
  </Block>;
}

// Cartão no topo para quem está na 7ª falta seguida (uma antes da pausa): para a própria pessoa e, para o líder,
// também a lista de quem está nessa situação. Não dá para fechar: some sozinho quando a pessoa marca presença.
function LastMissNotice(){
  const g = useGroups(), me = useAuth(s => s.email), leader = amGroupAdmin();
  const stand = (m: typeof g.members[number]) => rehearsalStanding(m.email, g.events, g.attendance, Date.now(), outMark(m));
  const active = g.members.filter(isActive).map(m => ({email: m.email, sd: stand(m)}));
  const last = active.filter(x => onLastMiss(x.sd)).map(x => x.email), comeback = active.filter(x => onLastComeback(x.sd)).map(x => x.email);
  const mine = last.includes(me), others = last.filter(e => e !== me);
  // Falta 1 ensaio para sair da pausa: aviso animador para a pessoa e, para o líder, a lista de quem está nessa.
  const back = comeback.includes(me), backOthers = comeback.filter(e => e !== me);
  const card = (id: string, title: string, hint: string, cls = "absence-notice", icon = "flame") => <section className={"card home-block wide birthday-notice " + cls} id={id} role="status">
    <Icon name={icon}/>
    <div className="birthday-notice-text"><b>{title}</b><span className="sub">{hint}</span></div>
  </section>;
  const list = (emails: string[]) => new Intl.ListFormat(locale(), {style: "long", type: "conjunction"}).format(emails.map(e => personName(e).split(" ")[0]));
  const names = list(others);
  return <>
    {back && card("home-back-mine", t("home.lastComebackMine"), t("home.lastComebackMineHint"), "comeback-notice", "check")}
    {leader && backOthers.length > 0 && card("home-back-who", t("home.lastComebackWho", {names: list(backOthers)}), t("home.lastComebackWhoHint"), "comeback-notice", "check")}
    {mine && card("home-miss-mine", t("home.lastMissMine"), t("home.lastMissMineHint"))}
    {leader && others.length > 0 && card("home-miss-who", t("home.lastMissWho", {names}), t("home.lastMissWhoHint"))}
  </>;
}

// Cartão no topo, só no dia do aniversário: lembra de mandar os parabéns. Para o próprio aniversariante vira uma
// mensagem de parabéns. Dispensar vale até o aniversário do ano seguinte e fica neste aparelho (não vai à rede).
function BirthdayNotice(){
  const g = useGroups(), me = useAuth(s => s.email);
  const today = dayKey(new Date()), dismissed = store.setting<string[]>("bdayDismissed", []);
  const list = birthdayNotice(g.members, today, dismissed), mine = list.find(p => p.email === me);
  const others = list.filter(p => p.email !== me);
  if(!list.length) return null;
  const first = (email: string) => personName(email).split(" ")[0];
  const names = new Intl.ListFormat(locale(), {style: "long", type: "conjunction"}).format(others.map(p => first(p.email)));
  // Guarda só as dispensas do ano corrente para a lista não crescer.
  const dismiss = (emails: string[]) => store.setSetting("bdayDismissed", [...dismissed.filter(k => k.endsWith(":" + today.slice(0, 4))), ...emails.map(e => birthdayKey(e, today))]);
  const card = (id: string, title: string, hint: string, emails: string[]) => <section className="card home-block wide birthday-notice" id={id} role="status">
    <Icon name="gift"/>
    <div className="birthday-notice-text"><b>{title}</b><span className="sub">{hint}</span></div>
    <button type="button" className="icon-btn sm" aria-label={t("common.close")} onClick={() => dismiss(emails)}><Icon name="x" sm/></button>
  </section>;
  return <>
    {mine && card("home-bday-mine", t("home.bdayMine", {name: first(mine.email)}), t("home.bdayMineHint"), [mine.email])}
    {others.length > 0 && card("home-bday-notice", "🎂 " + t("home.bdayWho", {names}), t("home.bdayHint"), others.map(p => p.email))}
  </>;
}

// Cartão no topo depois do ensaio: pergunta se a pessoa (escalada) foi, para marcar sem abrir a Agenda. Vale enquanto a
// chamada está aberta e a pessoa ainda não tem marcação; mostra o ensaio mais recente.
function pendingRehearsal(me: string): GEvent | undefined {
  // Também depois de fechada a chamada (a Agenda ainda deixa marcar), até 7 dias depois do ensaio.
  const g = useGroups.getState(), now = Date.now(), WEEK = 7 * 24 * 3600 * 1000;
  // Quem nunca respondeu já tem o alerta (UnansweredAlert): aqui não repete.
  const alerted = new Set(unansweredRehearsals(g.events, g.roster, g.attendance, now).filter(x => x.emails.includes(me)).map(x => x.event.id));
  return [...g.events].filter(x => !alerted.has(x.id)).filter(x => x.kind === "rehearsal" && new Date(x.starts_at).getTime() + STAY_MS <= now && now - new Date(x.starts_at).getTime() < WEEK
    && g.roster.some(r => r.event_id === x.id && r.email === me) && !g.attendance.some(a => a.event_id === x.id && a.email === me))
    .sort((a, b) => b.starts_at.localeCompare(a.starts_at))[0];
}
// Alerta forte no topo, depois do ensaio: escalado que nunca respondeu (nem Confirmar nem Não posso) e não tem presença
// marcada. Fica até a pessoa resolver (Estive / Não estive ali mesmo, ou Detalhes). Para o líder, a lista de quem falta resolver.
function UnansweredAlert(){
  const g = useGroups(), me = useAuth(s => s.email), leader = amGroupAdmin();
  const [busy, setBusy] = useState("");
  const all = unansweredRehearsals(g.events, g.roster, g.attendance);
  const mine = all.filter(x => x.emails.includes(me)).map(x => x.event);
  const others = leader ? all.map(x => ({event: x.event, emails: x.emails.filter(m => m !== me && g.members.some(y => y.email === m && isActive(y)))})).filter(x => x.emails.length > 0) : [];
  const mark = async (e: GEvent, v: "present" | "absent") => {
    setBusy(e.id + v); const ok = await setMyAttendance(e.id, v).finally(() => setBusy(""));
    toast(t(ok ? "group.saved" : "profile.saveFail"), ok ? undefined : {label: t("common.retry"), run: () => mark(e, v)});
  };
  const first = (email: string) => personName(email).split(" ")[0];
  return <>
    {mine.length > 0 && <section className="card home-block wide unanswered-alert" id="home-unanswered" role="alert" aria-labelledby="home-unanswered-h">
      <div className="home-block-head"><SecHead id="home-unanswered-h"><Icon name="flame" sm/>{tn("home.unansweredMine", mine.length)}</SecHead></div>
      <span className="sub">{t("home.unansweredHint")}</span>
      <ul className="unanswered-list">{mine.map(e => <li key={e.id}>
        <span className="unanswered-what"><b>{eventTitle(e)}</b><span className="sub">{longDay(new Date(e.starts_at))} · {timeOf(e.starts_at)}</span></span>
        <div className="reply-btns" role="group" aria-label={eventTitle(e)}>
          <button type="button" className="btn sm reply-yes" aria-busy={busy === e.id + "present"} disabled={busy !== ""} onClick={() => mark(e, "present")}>{busy === e.id + "present" ? <Spin/> : <Icon name="check" sm/>} {t("group.checkInPast")}</button>
          <button type="button" className="btn sm reply-no" aria-busy={busy === e.id + "absent"} disabled={busy !== ""} onClick={() => mark(e, "absent")}>{busy === e.id + "absent" ? <Spin/> : <Icon name="x" sm/>} {t("group.notThere")}</button>
          <GoLink onClick={() => openGroup("agenda", e.id)}>{t("home.details")}</GoLink>
        </div>
      </li>)}</ul>
    </section>}
    {others.length > 0 && <section className="card home-block wide birthday-notice absence-notice" id="home-unanswered-who" role="status">
      <Icon name="flame"/>
      <div className="birthday-notice-text"><b>{t("home.unansweredWho", {n: new Set(others.flatMap(x => x.emails)).size})}</b>
        <ul className="unanswered-who">{others.slice(0, 3).map(x => <li key={x.event.id}><button type="button" className="link-btn" onClick={() => openGroup("agenda", x.event.id)}>{eventTitle(x.event)} · {shortDay(new Date(x.event.starts_at))}</button>: {x.emails.map(first).join(", ")}</li>)}</ul></div>
    </section>}
  </>;
}
function RehearsalCheck({e}: {e: GEvent}){
  const [busy, setBusy] = useState("");
  const mark = async (v: "present" | "absent") => {
    setBusy(v); const ok = await setMyAttendance(e.id, v).finally(() => setBusy(""));
    toast(t(ok ? "group.saved" : "profile.saveFail"), ok ? undefined : {label: t("common.retry"), run: () => mark(v)});
  };
  return <section className="card home-block wide rehearsal-check" id="home-check" aria-labelledby="home-check-h">
    <div className="home-block-head"><SecHead id="home-check-h">{t("home.wasThere")}</SecHead><GoLink onClick={() => openGroup("agenda", e.id)}>{t("home.details")}</GoLink></div>
    <span className="sub">{eventTitle(e)} · {longDay(new Date(e.starts_at))} · {timeOf(e.starts_at)}</span>
    <div className="reply-btns" role="group" aria-label={t("home.wasThere")}>
      <button type="button" className="btn sm reply-yes" aria-busy={busy === "present"} disabled={busy !== ""} onClick={() => mark("present")}>{busy === "present" ? <Spin/> : <Icon name="check" sm/>} {t("group.checkInPast")}</button>
      <button type="button" className="btn sm reply-no" aria-busy={busy === "absent"} disabled={busy !== ""} onClick={() => mark("absent")}>{busy === "absent" ? <Spin/> : <Icon name="x" sm/>} {t("group.notThere")}</button>
    </div>
  </section>;
}

// Os próximos 7 dias, de hoje em diante: um ponto nos dias com evento do grupo (na cor de destaque quando a
// pessoa está escalada). Tocar no dia abre o primeiro evento dele na agenda.
function WeekStrip({upcoming}: {upcoming: GEvent[]}){
  const g = useGroups(), me = useAuth(s => s.email), now = new Date();
  const days = Array.from({length: 7}, (_, i) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + i));
  return <ol className="home-week" aria-label={t("home.week")}>{days.map((d, i) => {
    const evs = upcoming.filter(e => eventDay(e) === dayKey(d));
    const mine = evs.some(e => g.roster.some(r => r.event_id === e.id && r.email === me));
    const label = longDay(d) + (evs.length ? ": " + evs.map(eventTitle).join(", ") : "");
    return <li key={i}><button type="button" className={"home-day" + (i === 0 ? " today" : "")} disabled={!evs.length} aria-label={label}
      onClick={() => openGroup("agenda", evs[0].id)}>
      <small>{fmt({weekday: "short"}).format(d).replace(".", "")}</small><b>{d.getDate()}</b>
      <span className={"home-day-dot" + (mine ? " mine" : evs.length ? "" : " none")} aria-hidden="true"/>
    </button></li>;
  })}</ol>;
}

// O que estudar: só os repertórios do grupo ligados a um evento que ainda vai acontecer (menos o do próximo
// compromisso, que já tem o "Estudar"), na ordem dos eventos. Repertório sem evento futuro não é para o ensaio. Até 5 linhas.
function studyList(skip?: string | null): GroupSetlist[] {
  const g = useGroups.getState(), ids: string[] = [];
  for(const e of splitEvents(g.events).upcoming) if(e.setlist_id && e.setlist_id !== skip && !ids.includes(e.setlist_id)) ids.push(e.setlist_id);
  return ids.map(id => g.setlists.find(x => x.id === id)).filter((x): x is GroupSetlist => !!x).slice(0, 5);
}
function StudyBlock({list, wide}: {list: GroupSetlist[]; wide: boolean}){
  const g = useGroups();
  return <Block id="home-study" wide={wide} title={t("home.setlists")}
    link={g.setlists.length ? {label: t("home.seeAll"), run: () => openGroup("setlists")} : undefined}>
    <ul className="home-groups">{list.map(x => <GroupSetRow key={x.id} set={x}/>)}</ul>
  </Block>;
}
function GroupSetRow({set}: {set: GroupSetlist}){
  return <LinkCard mark={<IconMark name="music"/>} title={set.name} sub={tn("song", set.songs)} onClick={() => openGroupSetlist(set)}/>;
}

// Os grupos (todos veem, com "Novo grupo"): tocar abre o grupo. O aberto agora usa os números já carregados.
// Fixar: um grupo só, que vem primeiro (os outros seguem em ordem alfabética). Fixar outro troca o fixado.
// Fica neste aparelho, como as outras preferências.
function Groups({upcoming, wide}: {upcoming: number; wide: boolean}){
  const g = useGroups(), n = g.groups.filter(x => x.mine).length;
  return <Block id="home-group" className="home-group" wide={wide} title={tn("home.groups", n)} count={n > 1 ? n : 0}
    action={<button type="button" className="link-btn" id="home-new-group" onClick={() => openDialog("newGroup", {})}><Icon name="plus" sm/> {t("group.newGroupTitle")}</button>}>
    <GroupCards upcoming={upcoming} onlyMine/>
  </Block>;
}

// O próximo compromisso, em destaque: quando, onde, minha função, as duas respostas (Confirmar / Não posso) e
// "Estudar" (abre o repertório da data na folha) sem sair do Início. Quem não está na escala vê o evento e o
// aviso de que não está escalado; o líder vê também quantos já confirmaram.
function NextCard({e, mine, leader, needSub, wide}: {e: GEvent; mine: boolean; leader: boolean; needSub: number; wide: boolean}){
  const g = useGroups(), me = useAuth(s => s.email);
  const rows = g.roster.filter(r => r.event_id === e.id && r.email === me), set = g.setlists.find(x => x.id === e.setlist_id);
  const d = new Date(e.starts_at), roles = sortRoles(rows.map(r => r.role).filter(Boolean));
  return <Block id="home-next" className={"home-next " + e.kind} wide={wide} title={t(mine ? "home.next" : "home.nextGroup")} link={{label: t("home.details"), run: () => openGroup("agenda", e.id)}}>
    <div className="next-when"><b>{capFirst(shortDay(d))}</b><span>· {timeOf(e.starts_at)}{e.call_at && " · " + t("group.callAt", {time: timeOf(e.call_at)})}</span><span className="sub">{relDay(e.starts_at)}</span></div>
    <b className="next-title">{eventTitle(e)}</b>
    {(e.place || roles.length > 0) && <span className="sub next-meta">{e.place}{roles.length > 0 && <span className="roster-chips">{roles.map(x => <span key={x} className="chip role">{x}</span>)}</span>}</span>}
    {!mine && <span className="sub">{t("home.noScales")}</span>}
    {leader && <Replies e={e}/>}
    {needSub > 0 && <span className="event-chips"><span className="chip st-no">{tn("group.needSub", needSub)}</span></span>}
    {mine && <ReplySeg e={e}/>}
    {(set || e.setlist_url) && <div className="next-acts">
      {set && <button type="button" className="btn primary sm" onClick={() => openGroupSetlist(set)}><Icon name="music" sm/> {t("home.study")}</button>}
      {set && <button type="button" className="btn ghost sm" onClick={() => openGroupSetlist(set, true)}><Icon name="stage" sm/> {t("medley.stage")}</button>}
      {e.setlist_url && <a className={"btn sm setlist-url " + (set ? "ghost" : "primary")} href={e.setlist_url} target="_blank" rel="noopener noreferrer"><Icon name="link" sm/> {t("group.openSetlistUrl")}</a>}</div>}
  </Block>;
}
