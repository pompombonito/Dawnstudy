import { useRef } from "react";
import {
  BookOpen, Ellipsis, FolderOpen, Gamepad2, Info, Mic, Plus,
  Search, ShieldCheck, UserRound, Users, X,
} from "lucide-react";
import { DawnMark } from "./DawnArtwork";

const destinations = {
  study: ["Study desk", BookOpen], library: ["My Library", FolderOpen],
  finder: ["PDF Finder", Search], voice: ["Voice review", Mic],
  friends: ["Friends", Users], games: ["Play together", Gamepad2],
  profile: ["My profile", UserRound], agreement: ["Agreement & privacy", ShieldCheck],
  about: ["About Dawnstudy", Info],
} as const;
export type WorkspaceView = keyof typeof destinations;

export function Wordmark() {
  return <><DawnMark className="brand-icon"/><span className="brand-copy">
    <span>dawn<span className="brand-light">study</span></span><small>by Devon</small>
  </span></>;
}

export default function WorkspaceNavigation({ active, navigate, newSet, disabled, count, inSession }: {
  active: WorkspaceView;
  navigate: (view: WorkspaceView) => void;
  newSet: () => void;
  disabled: boolean;
  count: number;
  inSession: boolean;
}) {
  const drawer = useRef<HTMLDialogElement>(null);
  const go = (view: WorkspaceView) => {
    drawer.current?.close();
    navigate(view);
  };
  function link(key: WorkspaceView, short?: string) {
    const [label, Icon] = destinations[key];
    return <button type="button" className="nav-item" aria-current={active === key ? "page" : undefined} onClick={() => go(key)}>
      <Icon size={19}/><span className="nav-label">{short || label}</span>
      {key === "library" && count > 0 && !short && <span className="set-count">{count}</span>}
    </button>;
  }
  const create = <button className="new-session-button" disabled={disabled} onClick={() => {
    drawer.current?.close();
    newSet();
  }}><Plus size={18}/>New study set</button>;
  const secondary = <>
    {link("voice")}
    <div className="nav-group">Community</div>
    {link("friends")}{link("games")}{link("profile")}
    <div className="nav-footer">{link("agreement")}{link("about")}</div>
  </>;
  return <>
    <aside className="sidebar">
      <button className="brand" onClick={() => go("study")}><Wordmark/></button>
      <nav className="desktop-navigation" aria-label="Workspace">
        {(active !== "study" || inSession) && create}
        <div className="nav-group">Workspace</div>
        {link("study")}{link("library")}{link("finder")}{secondary}
      </nav>
    </aside>
    <nav className="mobile-bottom-nav" aria-label="Main navigation">
      {link("study", "Study")}{link("library", "Library")}{link("finder", "Finder")}
      <button className="nav-item" aria-haspopup="dialog" aria-current={["study", "library", "finder"].includes(active) ? undefined : "page"}
        onClick={() => drawer.current?.showModal()}><Ellipsis size={19}/><span>More</span></button>
    </nav>
    <dialog className="nav-sheet" ref={drawer} aria-label="More destinations" onClick={event => {
      if (event.target === drawer.current) drawer.current.close();
    }}>
      <nav aria-label="Other destinations">
        <div className="sheet-head">More<button className="plain-icon" aria-label="Close navigation" onClick={() => drawer.current?.close()}><X size={20}/></button></div>
        {(active !== "study" || inSession) && create}
        {secondary}
      </nav>
    </dialog>
  </>;
}

// The papers echo the source choices and stay inside the drop target.
export function UploadMark() {
  return <svg className="upload-mark" viewBox="0 0 104 72" fill="none" aria-hidden="true">
    <rect x="11" y="17" width="41" height="49" rx="6" transform="rotate(-15 11 17)" fill="#FFC768"/>
    <rect x="55" y="6" width="40" height="49" rx="6" transform="rotate(14 55 6)" fill="var(--ui-primary)" opacity=".68"/>
    <rect x="30" y="3" width="44" height="57" rx="6" fill="var(--card)" stroke="var(--ui-primary)" strokeWidth="2"/>
    <path d="M40 15h17m-17 8h24m-24 8h13" stroke="var(--ui-primary)" opacity=".48" strokeWidth="3" strokeLinecap="round"/>
    <path d="M30 67a12 12 0 0 1-1-24 19 19 0 0 1 36-3 14 14 0 1 1 6 27Z" fill="var(--ui-primary)" stroke="var(--card)" strokeWidth="2.5"/>
    <path d="M51 59V42m-7 7 7-7 7 7" stroke="var(--ui-on-primary)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>;
}
