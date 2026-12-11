// Local do evento. Com link da localização (place_url) vira um link que abre o mapa em outra aba; sem o texto do local,
// o link se chama "Ver no mapa". Sem nenhum dos dois, não mostra nada.
import { t } from "../lib/i18n";
import { Icon } from "./Icon";

export function PlaceLink({e, noIcon}: {e: {place: string; place_url?: string}; noIcon?: boolean}){
  if(!e.place && !e.place_url) return null;
  if(!e.place_url) return <>{e.place}</>;
  return <a className="place-link" href={e.place_url} target="_blank" rel="noopener noreferrer" onClick={ev => ev.stopPropagation()}>{!noIcon && <><Icon name="pin" sm/> </>}{e.place || t("group.mapOpen")}</a>;
}
