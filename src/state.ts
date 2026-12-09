// Estado da interface (Zustand): página aberta, idioma, avisos e janelas abertas.
// Os dados (músicas, repertórios, preferências) ficam em lib/store e avisam por useData().
import type { LibRef } from "./repertoire";
import { create } from "zustand";
import { useEffect, useRef, useSyncExternalStore, type RefObject } from "react";
import { flushSync } from "react-dom";
import * as store from "./lib/store";
import { setLang, getLang, t, type Lang } from "./lib/i18n";
import { vt, type VtKind } from "./lib/util";
import type { Allowed } from "./lib/cloud";

// A barra de abas tem Início, Grupo e Mais. O repertório (medley) fica dentro do Grupo; o perfil abre pela
// bolinha e Usuários (só admin) pelo Perfil.
export type View = "home" | "medley" | "group" | "groups" | "study" | "tools" | "more" | "profile" | "people" | "song";
export const VIEWS: View[] = ["home", "medley", "group", "groups", "study", "tools", "more", "profile", "people", "song"];

export interface ToastAction { label: string; run: () => void }
export interface Toast { id: number; msg: string; action?: ToastAction; sticky?: boolean; out?: boolean }

// Cada janela recebe seus dados ao abrir.
export interface DialogProps {
  picker: Record<string, never>;
  // Pôr ou tirar uma música ou um medley da Biblioteca de cada repertório.
  addTo: LibRef;
  // Escolher as músicas que entram na folha do repertório (id).
  sheetPick: {id: string};
  install: Record<string, never>;
  chord: {symbol: string; songKey: string};
  player: {url: string; title: string};
  confirm: {title: string; message: string; strong?: string; confirm?: string; cancel?: string; resolve: (ok: boolean) => void};
  // Escolher o novo líder do grupo antes de tirar o atual. options: os outros membros; allowNone: pode ficar
  // sem líder (só admin do app); mine: quem tira é o próprio líder. Resolve o e-mail ("" = sem líder) ou null.
  leader: {group: string; current: string; options: {value: string; label: string; sub?: string}[]; allowNone: boolean; mine: boolean; resolve: (email: string | null) => void};
  help: {page: View};
  ear: {text: string; songKey: string; onApply: (text: string, key: string) => void};
  // id null: evento novo no dia (AAAA-MM-DD).
  event: {id: string | null; day: string};
  // Recortar a foto escolhida (src: link local da imagem, URL.createObjectURL): a do perfil ou, com gid, a do grupo.
  photo: {src: string; gid?: string};
  // Detalhes de uma pessoa (só leitura): do grupo aberto ou, fora dele, com os dados da lista de acesso.
  // manage: aberto pela página Usuários, traz a linha da lista de acesso e o que fazer quando algo muda nela.
  eventDetail: {id: string};
  member: {email: string; eventId?: string; person?: {name: string; phone: string; birthday: string | null; photo: string}; manage?: {row: Allowed; onChanged: () => void; noGroup?: boolean}};
  // Editar o grupo aberto (foto, nome, excluir) e criar outro grupo.
  group: Record<string, never>;
  // Trocar de grupo: lista com a marca e o nome de cada um (folha embaixo no celular).
  groupSwitch: Record<string, never>;
  newGroup: Record<string, never>;
  // Sugerir uma música para a lista Para aprender do grupo (id null) ou editar uma sugestão.
  learn: {id: string | null};
  // Adicionar músicas ao repertório aberto só com links (uma por linha).
  linkSongs: Record<string, never>;
}
export type DialogName = keyof DialogProps;

interface UIState {
  view: View;
  trailTick: number; // muda a cada passo do histórico do Voltar, para o rótulo "Voltar para…" redesenhar
  lang: Lang;
  toasts: Toast[];
  dialogs: {[K in DialogName]?: DialogProps[K]};
  stageOpen: boolean;
  // Itens abertos na edição do repertório.
  expanded: Set<string>;
  // Evento que o Início mandou abrir na agenda do grupo.
  eventFocus: string;
  // Músicas fora da folha (impressão e PDF), por repertório: os itemId desmarcados. Só nesta sessão.
  sheetSkip: Record<string, string[]>;
}

export const useUI = create<UIState>(() => ({
  view: "medley", trailTick: 0, lang: "pt", toasts: [], dialogs: {}, stageOpen: false, expanded: new Set(), eventFocus: "", sheetSkip: {}
}));

// Os dados mudaram (qualquer música, repertório ou preferência): redesenha quem usa.
export function useData(){ return useSyncExternalStore(store.subscribe, store.getVersion); }

// ---------- avisos ----------
let toastId = 0;
export function toast(msg: string, action?: ToastAction, {sticky = false} = {}){
  const id = ++toastId;
  useUI.setState(s => ({toasts: [...s.toasts, {id, msg, action, sticky}]}));
  if(!sticky) setTimeout(() => closeToast(id), action ? 6000 : 3200);
  return id;
}
export function closeToast(id: number){
  useUI.setState(s => ({toasts: s.toasts.map(x => x.id === id ? {...x, out: true} : x)}));
  setTimeout(() => useUI.setState(s => ({toasts: s.toasts.filter(x => x.id !== id)})), 260);
}

// ---------- janelas ----------
export function openDialog<K extends DialogName>(name: K, props: DialogProps[K]){
  useUI.setState(s => ({dialogs: {...s.dialogs, [name]: props}}));
}
export function closeDialog(name: DialogName){
  useUI.setState(s => { const d = {...s.dialogs}; delete d[name]; return {dialogs: d}; });
}
// Confirmação antes de excluir. Resolve true quando a pessoa confirma.
// strong: trecho da mensagem (ex.: o nome do que será removido) que aparece em destaque.
export function confirmDialog(p: {title: string; message: string; strong?: string; confirm?: string; cancel?: string}){
  return new Promise<boolean>(resolve => openDialog("confirm", {...p, resolve}));
}

// ---------- alterações não salvas ----------
// Sair (Cancelar, X, Esc, voltar, clicar fora, trocar de página) com algo editado e não salvo pergunta antes de
// descartar. Cada janela diz se está alterada (Dialog, dirty); formulários dentro de página ou janela avisam com
// useUnsaved. A pergunta é sempre a mesma, em um lugar só.
interface Guard { el: () => Element | null; dirty: () => boolean }
const guards = new Set<Guard>();
const dialogDirty = new WeakMap<HTMLDialogElement, () => boolean>();
export function watchDialog(d: HTMLDialogElement, dirty: () => boolean){ dialogDirty.set(d, dirty); }
export function useUnsaved(el: RefObject<Element | null>, dirty: boolean){
  const cur = useRef(dirty); cur.current = dirty;
  useEffect(() => { const g: Guard = {el: () => el.current, dirty: () => cur.current}; guards.add(g); return () => { guards.delete(g); }; }, [el]);
}
export function dialogUnsaved(d: HTMLDialogElement){
  return !!dialogDirty.get(d)?.() || [...guards].some(g => { const e = g.el(); return !!e && d.contains(e) && g.dirty(); });
}
// Formulário solto na página (fora de janela) com alterações.
function pageUnsaved(){ return [...guards].some(g => { const e = g.el(); return !!e && !e.closest("dialog") && g.dirty(); }); }
export function confirmUnsaved(){
  return confirmDialog({title: t("unsaved.title"), message: t("unsaved.msg"), confirm: t("unsaved.discard"), cancel: t("unsaved.keep")});
}
// Fecha como Cancelar; com alterações, só depois de a pessoa confirmar que quer descartar.
const asking = new WeakSet<HTMLDialogElement>();
export async function requestClose(d: HTMLDialogElement){
  if(!dialogUnsaved(d)){ d.close("cancel"); return true; }
  if(asking.has(d)) return false;
  asking.add(d);
  const ok = await confirmUnsaved().finally(() => asking.delete(d));
  if(ok) d.close("cancel");
  return ok;
}
// Fechar a aba ou recarregar: o navegador mostra o aviso dele (o texto não é personalizável).
addEventListener("beforeunload", e => {
  if(pageUnsaved() || [...document.querySelectorAll<HTMLDialogElement>("dialog[open]")].some(dialogUnsaved)) e.preventDefault();
});

// Novo líder do grupo: resolve o e-mail escolhido, "" para ficar sem líder, ou null se a pessoa cancelar.
export function pickLeaderDialog(p: Omit<DialogProps["leader"], "resolve">){
  return new Promise<string | null>(resolve => openDialog("leader", {...p, resolve}));
}

// ---------- navegação e idioma ----------
// Aplica a mudança dentro de uma transição animada (o React desenha na hora, com flushSync).
export function animate(run: () => void, kind: VtKind = "fade"){ return vt(() => flushSync(run), kind); }

// Cada página tem seu endereço (#home, #library, #study...; o repertório fica sem hash), para o voltar
// do navegador e do mouse trocar de tela.
export function viewFromHash(): View | null {
  const h = location.hash.slice(1);
  return (VIEWS as string[]).includes(h) ? h as View : null;
}
export function viewUrl(view: View){ return location.pathname + location.search + (view === "medley" ? "" : "#" + view); }
// Palco e janelas abertas ganham uma entrada no histórico: o voltar (botão do mouse, gesto do celular) fecha
// o que está por cima em vez de sair da página. "depth" conta as entradas que criamos; "skip" ignora o
// popstate que nós mesmos provocamos ao fechar pela interface.
let depth = 0, skip = false;
const overlays = (s: {stageOpen: boolean; dialogs: object}) => (s.stageOpen ? 1 : 0) + Object.keys(s.dialogs).length;
useUI.subscribe(s => {
  const n = overlays(s);
  if(n > depth){ while(depth < n){ history.pushState(null, "", location.href); depth++; } }
  else if(n < depth){ const d = depth - n; depth = n; skip = true; history.go(-d); }
});
function closeTopOverlay(){
  const open = document.querySelectorAll<HTMLDialogElement>("dialog[open]");
  if(!open.length){ useUI.setState({stageOpen: false}); return; }
  const d = open[open.length - 1];
  // Com alterações a janela continua aberta: devolve a entrada do histórico que o voltar tirou e pergunta.
  if(dialogUnsaved(d)){ history.pushState(null, "", location.href); depth++; }
  requestClose(d);
}
addEventListener("popstate", () => {
  if(skip){ skip = false; return; }
  if(depth > 0){ depth--; closeTopOverlay(); return; }
  const v =viewFromHash() ?? (location.hash ? null : "medley");
  if(v && v !== useUI.getState().view) go(v, {push: false});
});

// Lugares por onde a pessoa passou: o "Voltar" leva ao anterior de verdade (e só cai no padrão da página sem histórico).
// Um lugar é uma página ("home", "more"...) ou, no grupo, a aba de baixo: "group:agenda", "group:library" ou "group:members".
// Cada passo guarda de onde a pessoa saiu (sem repetir o mesmo lugar em seguida); o Voltar tira o último, sempre a tela anterior.
// Fica na sessão da aba para sobreviver ao refresh, como o histórico do navegador.
const TRAIL_KEY = "acordia.trail";
const okPlace = (x: unknown) => typeof x === "string" && ((VIEWS as string[]).includes(x) || x.startsWith("group:"));
const trail: string[] = (() => { try{ const a = JSON.parse(sessionStorage.getItem(TRAIL_KEY) || "[]"); return Array.isArray(a) ? a.filter(okPlace) : []; }catch(e){ return []; } })();
const saveTrail = () => { useUI.setState(s => ({trailTick: s.trailTick + 1})); try{ sessionStorage.setItem(TRAIL_KEY, JSON.stringify(trail)); }catch(e){} };
const tabPlace = () => { const t = store.data.settings.groupTab; return "group:" + (t === "agenda" || t === "members" ? t : "library"); };
export const place = (view: View = useUI.getState().view) => view === "group" ? tabPlace() : view;
// Registra que a pessoa saiu de "from" (ou do lugar atual) rumo a "to".
export function pushTrail(to: string, from: string = place()){
  if(from !== to && trail[trail.length - 1] !== from){ trail.push(from); if(trail.length > 30) trail.shift(); }
  saveTrail();
}
// Entradas iguais ao lugar atual (sobras de refresh, voltar do navegador...) são ignoradas: o Voltar nunca "fica preso" nelas.
// Só lê (é chamada ao desenhar o botão, inclusive da página que está saindo): quem apaga é o goBack.
const lastOther = () => { let i = trail.length - 1; const here = place(); while(i >= 0 && trail[i] === here) i--; return i; };
export const backTarget = (fallback: string): string => trail[lastOther()] ?? fallback;
export function goBack(fallback: string){
  trail.length = lastOther() + 1;
  const to = backTarget(fallback);
  if(!to.startsWith("group:")) return go(to, {back: true});
  const tab = to.slice(6);
  if(tab === "library"){ const t = store.data.settings.groupTab; if(t === "agenda" || t === "members" || !t) store.setSetting("groupTab", "setlists"); }
  else store.setSetting("groupTab", tab);
  if(useUI.getState().view === "group"){ trail.pop(); saveTrail(); window.scrollTo({top: 0, behavior: "smooth"}); return; }
  go("group", {back: true});
}
export function go(v: string, {instant = false, push = true, force = false, back = false} = {}){
  const view = (VIEWS as string[]).includes(v) ? v as View : "medley";
  // Já na página: só volta ao topo, sem transição (ela fazia a tela piscar).
  if(view === useUI.getState().view){ window.scrollTo({top: 0, behavior: "smooth"}); return null; }
  // Formulário da página com alterações: pergunta antes de sair. No voltar do navegador o endereço já mudou, então volta a ele.
  if(!force && pageUnsaved()){
    if(!push) history.pushState(null, "", viewUrl(useUI.getState().view));
    confirmUnsaved().then(ok => { if(ok) go(v, {instant, force: true, back}); });
    return null;
  }
  if(push) history.pushState(null, "", viewUrl(view));
  if(back){ trail.pop(); saveTrail(); }
  else if(push) pushTrail(place(view));
  else{ const i = trail.lastIndexOf(place(view)); if(i >= 0){ trail.length = i; saveTrail(); } } // voltar do navegador desfaz os passos até ali
  const run = () => { useUI.setState({view}); window.scrollTo({top: 0}); };
  if(instant){ run(); return null; }
  return animate(run, "slide");
}
export function changeLang(l: Lang){
  if(l === getLang()) return;
  store.setSetting("lang", l);
  animate(() => {
    const oldDefault = t("medley.defaultName");
    setLang(l);
    store.data.medleys.forEach(m => { if(m.name === oldDefault){ m.name = t("medley.defaultName"); store.saveMedley(m); } });
    useUI.setState({lang: l});
  });
}
export function toggleExpanded(id: string, open?: boolean){
  useUI.setState(s => {
    const e = new Set(s.expanded), now = open ?? !e.has(id);
    if(now) e.add(id); else e.delete(id);
    return {expanded: e};
  });
}
