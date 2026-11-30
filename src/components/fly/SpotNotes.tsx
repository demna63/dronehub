import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLanguage } from '../../contexts/useLanguage';
import { useToast } from '../../contexts/useToast';
import { REPUTATION } from '../../config/reputation';
import { usePilotNames } from '../../hooks/usePilotNames';
import { addSpotNote, deleteSpotNote, getSpotNotes, updateSpotNote } from '../../services/spotsService';
import { formatShortDate } from '../../utils/dates';
import type { SpotNote, User } from '../../types';

const MAX = REPUTATION.fly.noteMaxLength;
const INPUT = 'w-full rounded-[10px] border border-white/10 bg-bg px-3 py-2 text-sm text-ink placeholder:text-ink-3 focus:border-accent/50 focus:outline-none';
const SMALL = 'text-xs font-bold text-ink-3 hover:text-ink disabled:opacity-50';

interface SpotNotesProps {
  spotId: string;
  /** Notes can be added only to an approved spot (the rules say the same). */
  canAdd: boolean;
  currentUser: User | null;
  isModerator: boolean;
  onLoginRequest?: () => void;
}

/** Pilot notes on a spot: wind, access changes, where to park. Author edits; author or moderator deletes. */
const SpotNotes: React.FC<SpotNotesProps> = ({ spotId, canAdd, currentUser, isModerator, onLoginRequest }) => {
  const { t, language } = useLanguage();
  const { showToast } = useToast();
  const [notes, setNotes] = useState<SpotNote[] | null>(null);
  const [text, setText] = useState('');
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const names = usePilotNames((notes ?? []).map((n) => n.authorId), Boolean(currentUser));

  const load = useCallback(async () => {
    try { setNotes(await getSpotNotes(spotId)); } catch { setNotes([]); }
  }, [spotId]);
  useEffect(() => { void load(); }, [load]);

  const run = async (action: () => Promise<unknown>, failKey: string) => {
    setBusy(true);
    try { await action(); await load(); return true; } catch { showToast(t(failKey), 'error'); return false; } finally { setBusy(false); }
  };

  const add = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!currentUser) { onLoginRequest?.(); return; }
    if (await run(() => addSpotNote(spotId, currentUser.id, text), 'spot_note_failed')) setText('');
  };

  return (
    <section aria-labelledby="spot-notes" className="space-y-3">
      <h2 id="spot-notes" className="text-base font-extrabold text-ink">{t('spot_notes_title')}</h2>
      {canAdd && (currentUser ? (
        <form onSubmit={(e) => { void add(e); }} className="space-y-2">
          <label className="sr-only" htmlFor={`note-${spotId}`}>{t('spot_note_placeholder')}</label>
          <textarea id={`note-${spotId}`} className={`${INPUT} min-h-[70px]`} maxLength={MAX} placeholder={t('spot_note_placeholder')}
            value={text} onChange={(e) => setText(e.target.value)} />
          <button type="submit" disabled={busy || !text.trim()} className="h-9 rounded-[10px] bg-accent-fill px-4 text-sm font-bold text-white hover:bg-accent-fill-hover disabled:opacity-60">{t('spot_note_add')}</button>
        </form>
      ) : (
        <button type="button" onClick={onLoginRequest} className="text-sm font-bold text-accent hover:underline">{t('spot_note_sign_in')}</button>
      ))}
      {notes !== null && notes.length === 0 && <p className="text-sm text-ink-3">{t('spot_notes_empty')}</p>}
      <ul className="space-y-2">
        {(notes ?? []).map((note) => {
          const mine = currentUser?.id === note.authorId;
          return (
            <li key={note.id} className="rounded-xl border border-line bg-surface p-3 text-sm">
              <p className="text-xs text-ink-3">
                <Link to={`/u/${note.authorId}`} className="font-bold text-ink-2 hover:underline">{names[note.authorId]?.name || t('spot_note_pilot')}</Link>
                {note.createdAt ? ` · ${formatShortDate(note.createdAt, language)}` : ''}
              </p>
              {editing?.id === note.id ? (
                <div className="mt-1.5 space-y-2">
                  <textarea className={`${INPUT} min-h-[60px]`} maxLength={MAX} value={editing.text} aria-label={t('spot_note_edit')}
                    onChange={(e) => setEditing({ id: note.id, text: e.target.value })} />
                  <div className="flex gap-3">
                    <button type="button" className={SMALL} disabled={busy || !editing.text.trim()}
                      onClick={() => { void run(() => updateSpotNote(spotId, note.id, editing.text), 'spot_note_failed').then((ok) => { if (ok) setEditing(null); }); }}>
                      {t('action_save')}
                    </button>
                    <button type="button" className={SMALL} onClick={() => setEditing(null)}>{t('action_cancel')}</button>
                  </div>
                </div>
              ) : (
                <p className="mt-1 whitespace-pre-wrap text-ink">{note.text}</p>
              )}
              {(mine || isModerator) && editing?.id !== note.id && (
                <div className="mt-2 flex gap-3">
                  {mine && <button type="button" className={SMALL} onClick={() => setEditing({ id: note.id, text: note.text })}>{t('spot_note_edit')}</button>}
                  {confirmDelete === note.id ? (
                    <>
                      <button type="button" className={`${SMALL} text-bad`} disabled={busy}
                        onClick={() => { void run(() => deleteSpotNote(spotId, note.id), 'spot_note_failed').then(() => setConfirmDelete(null)); }}>
                        {t('spot_note_delete_confirm')}
                      </button>
                      <button type="button" className={SMALL} onClick={() => setConfirmDelete(null)}>{t('action_cancel')}</button>
                    </>
                  ) : (
                    <button type="button" className={SMALL} onClick={() => setConfirmDelete(note.id)}>{t('spot_note_delete')}</button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
};

export default SpotNotes;
