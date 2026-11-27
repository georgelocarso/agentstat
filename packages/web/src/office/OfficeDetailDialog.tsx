import { useEffect, useId, useRef } from 'react';
import type { OfficeStation } from '@agentstat/shared';
import { Pin, Archive, EyeOff, X } from 'lucide-react';
import { PixelCharacter } from './PixelCharacter';
import { officeStateBadge, officeStateLabel } from './office-state';
import { ApprovalControls } from '../components/ApprovalControls';

interface OfficeDetailDialogProps {
  station: OfficeStation | null;
  onClose: () => void;
  token?: string;
  pinned: boolean;
  onTogglePinned: (sessionId: string) => void;
  onArchive: (sessionId: string) => void;
  onHideFromOffice?: (sessionId: string) => void;
  historySummary?: string[];
}

export function OfficeDetailDialog({
  station,
  onClose,
  token,
  pinned,
  onTogglePinned,
  onArchive,
  onHideFromOffice,
  historySummary,
}: OfficeDetailDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (station) {
      if (!dialog.open) {
        if (typeof dialog.showModal === 'function') {
          dialog.showModal();
        } else {
          dialog.setAttribute('open', '');
        }
      }
      closeBtnRef.current?.focus();
    } else if (dialog.open) {
      if (typeof dialog.close === 'function') {
        dialog.close();
      } else {
        dialog.removeAttribute('open');
      }
    }
  }, [station]);

  // Light-dismiss fallback for browsers without native <dialog closedby="any">
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;

    let pressedOutside = false;
    const isOutside = (event: PointerEvent) => {
      const rect = dialog.getBoundingClientRect();
      return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      );
    };

    const onPointerDown = (event: PointerEvent) => {
      pressedOutside = isOutside(event);
    };
    const onPointerUp = (event: PointerEvent) => {
      if (pressedOutside && isOutside(event)) {
        if (typeof dialog.close === 'function') {
          dialog.close();
        } else {
          onClose();
        }
      }
    };

    dialog.addEventListener('pointerdown', onPointerDown);
    dialog.addEventListener('pointerup', onPointerUp);
    return () => {
      dialog.removeEventListener('pointerdown', onPointerDown);
      dialog.removeEventListener('pointerup', onPointerUp);
    };
  }, [onClose]);

  const badge = station ? officeStateBadge(station.state) : null;
  const needsApproval = station?.state === 'Approval' || station?.sessionState === 'waiting_approval';

  return (
    <dialog
      ref={dialogRef}
      className="office-dialog"
      aria-labelledby={titleId}
      onClose={onClose}
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      {station && badge && (
        <div className="office-dialog-inner">
          <div className="office-dialog-head">
            <div className="office-dialog-identity">
              <div className="detail-avatar">
                <PixelCharacter agentId={station.id} />
              </div>
              <div>
                <p className="office-eyebrow">STATION DETAIL</p>
                <h1 id={titleId} className="office-dialog-title">
                  {station.name}
                </h1>
                <div className="office-dialog-badges">
                  <span className={`office-badge ${badge.tone}`}>{officeStateLabel(station)}</span>
                  <span className="office-chip-tag">{station.role}</span>
                  <span className="office-chip-tag">Desk #{station.seat}</span>
                </div>
              </div>
            </div>

            <div className="office-dialog-actions">
              {onHideFromOffice && (
                <button
                  type="button"
                  className="office-icon-btn"
                  onClick={() => {
                    onHideFromOffice(station.id);
                    onClose();
                  }}
                  aria-label={`Hide ${station.name} from Office`}
                  title="Hide from Office view"
                >
                  <EyeOff className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                className={`office-icon-btn${pinned ? ' active' : ''}`}
                onClick={() => onTogglePinned(station.id)}
                aria-label={pinned ? `Unpin ${station.name}` : `Pin ${station.name}`}
                aria-pressed={pinned}
                title={pinned ? 'Unpin' : 'Pin'}
              >
                <Pin className="w-4 h-4" />
              </button>
              <button
                type="button"
                className="office-icon-btn"
                onClick={() => {
                  onArchive(station.id);
                  onClose();
                }}
                aria-label={`Archive ${station.name}`}
                title="Archive session"
              >
                <Archive className="w-4 h-4" />
              </button>
              <button
                ref={closeBtnRef}
                type="button"
                className="office-close-btn"
                onClick={() => dialogRef.current?.close?.() ?? onClose()}
                aria-label={`Close ${station.name} details`}
                autoFocus
              >
                <X className="w-4 h-4" />
                <span>Close</span>
              </button>
            </div>
          </div>

          {station.description && <p className="office-detail-desc">{station.description}</p>}
          {station.activity && <p className="office-detail-activity">{station.activity}</p>}

          {needsApproval && (
            <div className="office-approval-box">
              <p className="office-approval-heading">Pending Approval / Response</p>
              <p className="office-approval-prompt">{station.currentTask}</p>
              <ApprovalControls sessionId={station.id} token={token} variant="office" />
            </div>
          )}

          <dl className="office-detail-grid">
            <div>
              <dt>Current room</dt>
              <dd>
                {station.room} / {station.roomPosition}
              </dd>
            </div>
            <div>
              <dt>Agent type</dt>
              <dd>{station.agentType}</dd>
            </div>
            <div className="full">
              <dt>Current prompt / task</dt>
              <dd>{station.currentTask}</dd>
            </div>
            <div className="full">
              <dt>Latest reply / output</dt>
              <dd>{station.recentActivity}</dd>
            </div>
            {historySummary && historySummary.length > 0 && (
              <div className="full">
                <dt>Recent history</dt>
                <dd>
                  <ul className="office-history-list">
                    {historySummary.slice(-4).map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </dd>
              </div>
            )}
            <div className="full">
              <dt>Source / provenance</dt>
              <dd>{station.provenance}</dd>
            </div>
            <div className="full">
              <dt>Freshness</dt>
              <dd>{station.freshness}</dd>
            </div>
          </dl>
        </div>
      )}
    </dialog>
  );
}
