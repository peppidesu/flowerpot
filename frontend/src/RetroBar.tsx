import { Icon } from "./Icons";

interface RetroBarProps {
  locked: boolean;
  isOwner: boolean;
  ownerName: string | null;
  iAmDone: boolean;
  doneCount: number;
  peopleCount: number;
  waterLeft: number;
  waterBudget: number;
  presenting: boolean;
  canPresent: boolean;
  onDone: (done: boolean) => void;
  onLock: (locked: boolean) => void;
  onPresent: () => void;
}

/**
 * The retro's flow, under the top bar:
 * writing (everyone plants notes, marks themselves done) -> owner locks -> watering + owner presents notes.
 */
export function RetroBar(p: RetroBarProps) {
  const allDone = p.doneCount >= p.peopleCount;
  if (!p.locked) {
    return (
      <section className="retroBar" aria-label="Retro progress">
        <span className="phase">
          <Icon name="pencil" />
          <b>Planting</b>
        </span>
        <span className={`doneCount ${allDone ? "all" : ""}`} role="status">
          {p.doneCount}/{p.peopleCount} done
        </span>
        <button
          type="button"
          className={`btn small doneBtn ${p.iAmDone ? "on" : ""}`}
          aria-pressed={p.iAmDone}
          onClick={() => p.onDone(!p.iAmDone)}
        >
          <Icon name="check" size={18} fill="none" />
          {p.iAmDone ? "I'm done" : "Mark me done"}
        </button>
        <span className="spacer" />
        {p.isOwner ? (
          <button type="button" className={`btn lockBtn ${allDone ? "ready" : ""}`} onClick={() => p.onLock(true)}>
            <Icon name="lock" />
            Lock the board{allDone ? "" : " early"}
          </button>
        ) : (
          <span className="hint">
            {p.ownerName ? `${p.ownerName} locks the board when everyone is done` : "The room owner locks the board when everyone is done"}
          </span>
        )}
      </section>
    );
  }

  return (
    <section className="retroBar locked" aria-label="Retro progress">
      <span className="phase">
        <Icon name="lock" />
        <b>Board locked</b>
      </span>
      <span className="hint">Water the notes that matter most to you</span>
      <span className={`budget ${p.waterLeft === 0 ? "empty" : ""}`} role="status" title="Waters left (one per plant on the board)">
        <Icon name="drop" fill={p.waterLeft > 0 ? "#7cc4ff" : "#fffdf6"} />
        <b>{p.waterLeft}</b>/{p.waterBudget} left
      </span>
      <span className="spacer" />
      {p.isOwner && (
        <>
          {!p.presenting && (
            <button type="button" className="btn presentBtn" onClick={p.onPresent} disabled={!p.canPresent}>
              <Icon name="present" />
              Present notes
            </button>
          )}
          <button type="button" className="btn small" onClick={() => p.onLock(false)} title="Re-open the board for new notes">
            <Icon name="unlock" size={18} />
            Unlock
          </button>
        </>
      )}
    </section>
  );
}
