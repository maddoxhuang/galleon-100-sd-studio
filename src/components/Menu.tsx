import { useEffect, useEffectEvent, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { CheckIcon } from './Icons';

export interface MenuCommand {
    label: string;
    shortcut?: string;
    run: () => void;
    disabled?: boolean;
    /** Present for commands that are switched on and off. */
    checked?: boolean;
}
export type MenuEntry = MenuCommand | 'separator';
export interface MenuGroup { id: string; label: string; entries: MenuEntry[] }

interface ListProps {
    label: string;
    entries: MenuEntry[];
    /** Called before a chosen command runs, and when the menu is dismissed. */
    onClose: () => void;
    /** Moves to the menu beside this one. */
    onMove?: (step: 1 | -1) => void;
    className?: string;
    style?: CSSProperties;
}

function MenuList({ label, entries, onClose, onMove, className = '', style }: ListProps) {
    const list = useRef<HTMLDivElement>(null);
    useEffect(() => { list.current?.focus(); }, []);

    const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
        const index = items.indexOf(document.activeElement as HTMLButtonElement);
        const actions: Record<string, () => void> = {
            ArrowDown: () => items[(index + 1) % items.length]?.focus(),
            ArrowUp: () => items[(index <= 0 ? items.length : index) - 1]?.focus(),
            Home: () => items[0]?.focus(),
            End: () => items.at(-1)?.focus(),
            ArrowRight: () => onMove?.(1),
            ArrowLeft: () => onMove?.(-1),
            Escape: onClose,
            Tab: onClose,
        };
        const action = actions[event.key];
        if (!action) return;
        event.preventDefault();
        event.stopPropagation();
        action();
    };

    return (
        <div ref={list} role="menu" aria-label={label} className={`menu ${className}`} style={style} tabIndex={-1}
            onKeyDown={onKeyDown} onContextMenu={event => event.preventDefault()}>
            {entries.map((entry, index) => entry === 'separator' ? <div key={index} role="separator" /> : (
                <button key={index} type="button" tabIndex={-1} disabled={entry.disabled}
                    role={entry.checked === undefined ? 'menuitem' : 'menuitemcheckbox'} aria-checked={entry.checked}
                    onPointerEnter={event => event.currentTarget.focus()}
                    onClick={() => { onClose(); entry.run(); }}>
                    <span className="menu-check">{entry.checked && <CheckIcon size={13} />}</span>
                    <span className="menu-label">{entry.label}</span>
                    {entry.shortcut && <kbd>{entry.shortcut}</kbd>}
                </button>
            ))}
        </div>
    );
}

/** The menu bar in the title bar. Alt or F10 reaches it from the keyboard. */
export function MenuBar({ label, groups }: { label: string; groups: MenuGroup[] }) {
    const [open, setOpen] = useState<string | null>(null);
    const bar = useRef<HTMLDivElement>(null);
    const before = useRef<HTMLElement | null>(null);
    const altAlone = useRef(false);

    const headings = () => Array.from(bar.current?.querySelectorAll<HTMLButtonElement>('.menu-heading') ?? []);
    const remember = () => {
        const active = document.activeElement;
        if (active instanceof HTMLElement && !bar.current?.contains(active)) before.current = active;
    };
    const close = () => {
        setOpen(null);
        if (before.current?.isConnected) before.current.focus();
        else (document.activeElement as HTMLElement | null)?.blur();
        before.current = null;
    };
    const move = (from: number, step: number) => {
        const next = (from + step + groups.length) % groups.length;
        headings()[next]?.focus();
        if (open !== null) setOpen(groups[next].id);
    };

    const onKey = useEffectEvent((event: globalThis.KeyboardEvent) => {
        if (document.querySelector('dialog[open]')) return;
        const pressed = event.type === 'keydown';
        if (event.key === 'Alt') {
            event.preventDefault();
            if (pressed) { if (!event.repeat) altAlone.current = true; return; }
            if (!altAlone.current) return;
            altAlone.current = false;
        } else {
            altAlone.current = false;
            if (!pressed || event.key !== 'F10' || event.shiftKey) return;
            event.preventDefault();
        }
        if (bar.current?.contains(document.activeElement)) { close(); return; }
        remember();
        headings()[0]?.focus();
    });
    const dismiss = useEffectEvent(() => { altAlone.current = false; setOpen(null); });
    useEffect(() => {
        const key = (event: globalThis.KeyboardEvent) => onKey(event);
        const blur = () => dismiss();
        window.addEventListener('keydown', key);
        window.addEventListener('keyup', key);
        window.addEventListener('blur', blur);
        return () => {
            window.removeEventListener('keydown', key);
            window.removeEventListener('keyup', key);
            window.removeEventListener('blur', blur);
        };
    }, []);

    return (
        <div ref={bar} role="menubar" aria-label={label} className="menubar"
            onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(null); }}>
            {groups.map((group, index) => (
                <div key={group.id} className="menu-group">
                    <button type="button" role="menuitem" id={`menu-${group.id}`} className="menu-heading" tabIndex={-1}
                        aria-haspopup="menu" aria-expanded={open === group.id}
                        onPointerDown={event => {
                            // Handled here so that the focus stays known and the menu opens at once.
                            event.preventDefault();
                            if (event.button !== 0) return;
                            if (open === group.id) { close(); return; }
                            remember();
                            setOpen(group.id);
                        }}
                        onPointerEnter={() => { if (open !== null) setOpen(group.id); }}
                        onClick={event => { if (event.detail === 0) setOpen(group.id); }}
                        onKeyDown={event => {
                            const actions: Record<string, () => void> = {
                                ArrowRight: () => move(index, 1), ArrowLeft: () => move(index, -1),
                                ArrowDown: () => setOpen(group.id), Escape: close,
                            };
                            if (!actions[event.key]) return;
                            event.preventDefault();
                            event.stopPropagation();
                            actions[event.key]();
                        }}>
                        {group.label}
                    </button>
                    {open === group.id && <MenuList label={group.label} entries={group.entries} onClose={close} onMove={step => move(index, step)} />}
                </div>
            ))}
        </div>
    );
}

/** A menu at the pointer, kept inside the window. */
export function ContextMenu({ x, y, label, entries, onClose }: { x: number; y: number; label: string; entries: MenuEntry[]; onClose: () => void }) {
    const height = entries.reduce((sum, entry) => sum + (entry === 'separator' ? 9 : 28), 10);
    const dismiss = useEffectEvent(onClose);
    useEffect(() => {
        const blur = () => dismiss();
        window.addEventListener('blur', blur);
        return () => window.removeEventListener('blur', blur);
    }, []);
    return (
        <div onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) onClose(); }}>
            <MenuList label={label} entries={entries} onClose={onClose} className="context-menu" style={{
                left: Math.max(4, Math.min(x, window.innerWidth - 270)), top: Math.max(4, Math.min(y, window.innerHeight - height - 4)),
            }} />
        </div>
    );
}
