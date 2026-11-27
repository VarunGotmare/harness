// Right-click menus for paths and links, plus the run's "where do links open" context.
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { openPath, openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import { api, fmt } from "../api";
import { Icon } from "./Icon";

export interface MenuItem { label: string; icon?: string; run: () => void; hint?: string }
type Open = (e: { clientX: number; clientY: number; preventDefault: () => void; stopPropagation?: () => void }, items: MenuItem[]) => void;

const MenuCtx = createContext<{ open: Open; toast: (t: string, action?: MenuItem) => void }>({ open: () => {}, toast: () => {} });
export const useMenu = () => useContext(MenuCtx);

/** Where a link or path clicked in a run should go: that run's own browser and file viewer. */
export interface RunLinks { cwd: string; openFile: (path: string) => void; openUrl: (url: string) => void }
export const RunCtx = createContext<RunLinks | null>(null);
export const useRun = () => useContext(RunCtx);

export function MenuProvider({ children }: { children: ReactNode }) {
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [note, setNote] = useState<{ text: string; action?: MenuItem; n: number } | null>(null);
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const key = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("mousedown", close);
    window.addEventListener("blur", close);
    window.addEventListener("keydown", key);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("blur", close);
      window.removeEventListener("keydown", key);
      window.removeEventListener("scroll", close, true);
    };
  }, [menu]);
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), 4200);
    return () => clearTimeout(t);
  }, [note?.n]);
  const open: Open = (e, items) => {
    e.preventDefault();
    e.stopPropagation?.();
    const x = Math.min(e.clientX, window.innerWidth - 230);
    const y = Math.min(e.clientY, window.innerHeight - items.length * 34 - 16);
    setMenu({ x, y, items });
  };
  const toast = (text: string, action?: MenuItem) => setNote({ text, action, n: Date.now() });
  return (
    <MenuCtx.Provider value={{ open, toast }}>
      {children}
      <AnimatePresence>
        {menu && (
          <motion.div
            className="ctx-menu"
            style={{ left: menu.x, top: menu.y }}
            initial={{ opacity: 0, scale: 0.96, y: -4 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, transition: { duration: 0.08 } }}
            transition={{ duration: 0.12 }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            {menu.items.map((it, i) => (
              <button key={i} onClick={() => { setMenu(null); it.run(); }}>
                {it.icon && <Icon name={it.icon} size={13} />}
                <span>{it.label}</span>
                {it.hint && <span className="mute">{it.hint}</span>}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {note && (
          <motion.div className="toast" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }}>
            <Icon name="check" size={13} />
            <span>{note.text}</span>
            {note.action && <button onClick={() => { note.action!.run(); setNote(null); }}>{note.action.label}</button>}
          </motion.div>
        )}
      </AnimatePresence>
    </MenuCtx.Provider>
  );
}

// ---------- paths and links ----------

export const isUrl = (s: string) => /^https?:\/\//i.test(s);
/** Absolute (or ~) local path. */
export const isAbsPath = (s: string) => /^(~\/|\/(Users|home|tmp|var|private|Volumes|opt|etc|Applications|Library)\/)/.test(s);
/** Relative path with a file extension, e.g. src/App.tsx or ./notes.md. */
export const isRelPath = (s: string) => /^(\.{1,2}\/)?[\w@.-]+(\/[\w@.-]+)*\.[a-z0-9]{1,6}$/i.test(s) && !/^\d+(\.\d+)+$/.test(s) && !isUrl(s);

export function resolvePath(p: string, cwd: string) {
  const home = cwd.match(/^\/(Users|home)\/[^/]+/)?.[0] ?? "";
  if (p.startsWith("~/")) return home + p.slice(1);
  if (p.startsWith("/")) return p;
  return `${cwd.replace(/\/$/, "")}/${p.replace(/^\.\//, "")}`;
}

/** URL the webview can load for a local file (Tauri asset protocol). */
export const fileSrc = (p: string) => convertFileSrc(p);

export async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const t = document.createElement("textarea");
    t.value = text;
    document.body.appendChild(t);
    t.select();
    document.execCommand("copy");
    t.remove();
  }
}

export function pathItems(path: string, run: RunLinks | null, toast: (t: string, a?: MenuItem) => void): MenuItem[] {
  return [
    ...(run ? [{ label: "Open in this run", icon: "file", run: () => run.openFile(path) }] : []),
    { label: "Open with default app", icon: "external", run: () => openPath(path).catch((e) => toast(String(e))) },
    { label: "Show in Finder", icon: "folder", run: () => revealItemInDir(path).catch((e) => toast(String(e))) },
    { label: "Copy path", icon: "copy", run: () => copy(path).then(() => toast("Path copied")) },
  ];
}

export function urlItems(url: string, run: RunLinks | null, toast: (t: string, a?: MenuItem) => void): MenuItem[] {
  return [
    ...(run ? [{ label: "Open in this run's browser", icon: "globe", run: () => run.openUrl(url) }] : []),
    { label: "Open in default browser", icon: "external", run: () => openUrl(url) },
    { label: "Copy link", icon: "copy", run: () => copy(url).then(() => toast("Link copied")) },
    {
      label: "Save to Downloads",
      icon: "download",
      run: () =>
        api.saveUrl(url).then(
          (p) => toast(`Saved ${fmt.base(p)}`, { label: "Show", run: () => revealItemInDir(p) }),
          (e) => toast(String(e)),
        ),
    },
  ];
}

/** A clickable path or link: left click opens it in the run, right click shows the menu. */
export function Ref({ target, children, className }: { target: string; children?: ReactNode; className?: string }) {
  const run = useRun();
  const { open, toast } = useMenu();
  const url = isUrl(target);
  const path = url ? target : resolvePath(target, run?.cwd ?? "");
  const click = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (url) (run ? run.openUrl(path) : openUrl(path));
    else if (run) run.openFile(path);
    else openPath(path).catch(() => revealItemInDir(path));
  };
  return (
    <a
      href={url ? target : undefined}
      className={`ref ${url ? "ref-url" : "ref-path"} ${className ?? ""}`}
      onClick={click}
      onContextMenu={(e) => open(e, url ? urlItems(path, run, toast) : pathItems(path, run, toast))}
      title={url ? `${target}\nClick to open here · right-click for more` : `${path}\nClick to open · right-click for Finder`}
    >
      {children ?? (url ? target : target)}
    </a>
  );
}

const SPLIT = /(https?:\/\/[^\s<>"'`)\]]+|(?:~|\/(?:Users|home|tmp|var|private|Volumes|opt|Applications|Library))\/[^\s<>"'`):,;\]]+)/g;

/** Turns URLs and absolute paths inside plain text into clickable refs. */
export function linkify(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(SPLIT)) {
    const raw = m[0].replace(/[.,;:!?]+$/, "");
    const i = m.index ?? 0;
    if (i > last) out.push(text.slice(last, i));
    out.push(<Ref key={i} target={raw} />);
    last = i + raw.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
