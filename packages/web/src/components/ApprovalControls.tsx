import { useState, type FormEvent } from 'react';

interface ApprovalControlsProps {
  sessionId: string;
  token?: string;
  variant?: 'modal' | 'office';
}

export async function sendSessionResponse(
  sessionId: string,
  answer: string,
  token?: string,
): Promise<{ ok: boolean; status?: number }> {
  try {
    const authToken = token ?? (typeof localStorage !== 'undefined' ? localStorage.getItem('agentstat_token') || '' : '');
    const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/respond`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
      },
      body: JSON.stringify({ answer }),
    });
    return { ok: res.ok, status: res.status };
  } catch {
    return { ok: false };
  }
}

export function ApprovalControls({ sessionId, token, variant = 'modal' }: ApprovalControlsProps) {
  const [customAnswer, setCustomAnswer] = useState('');
  const [respondStatus, setRespondStatus] = useState<string | null>(null);

  const handleSend = async (answer: string) => {
    const result = await sendSessionResponse(sessionId, answer, token);
    if (result.ok) {
      setRespondStatus(`Response "${answer}" sent to session`);
      setTimeout(() => setRespondStatus(null), 4000);
    } else if (result.status !== undefined) {
      setRespondStatus(`Failed to send response (${result.status})`);
    } else {
      setRespondStatus('Error sending response');
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (customAnswer.trim()) {
      void handleSend(customAnswer.trim());
      setCustomAnswer('');
    }
  };

  if (variant === 'office') {
    return (
      <>
        <div className="office-approval-controls">
          <button type="button" className="office-btn-approve" onClick={() => void handleSend('yes')}>
            Approve (yes)
          </button>
          <button type="button" className="office-btn-reject" onClick={() => void handleSend('no')}>
            Reject (no)
          </button>
          <form className="office-approval-form" onSubmit={handleSubmit}>
            <label htmlFor={`office-reply-${sessionId}`} className="visually-hidden">
              Custom reply
            </label>
            <input
              id={`office-reply-${sessionId}`}
              type="text"
              placeholder="Type custom reply..."
              value={customAnswer}
              onChange={(event) => setCustomAnswer(event.target.value)}
            />
            <button type="submit" className="office-btn-send">
              Send
            </button>
          </form>
        </div>
        {respondStatus && <p className="office-approval-status">{respondStatus}</p>}
      </>
    );
  }

  return (
    <div className="mt-4 pt-3 border-t border-amber-500/30">
      <div className="text-xs font-semibold text-amber-300 mb-2">Submit Response or Approval:</div>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void handleSend('yes')}
          className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow-md shadow-emerald-950/50 transition-colors"
        >
          Approve (yes)
        </button>
        <button
          type="button"
          onClick={() => void handleSend('no')}
          className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-red-600/80 hover:bg-red-600 text-white transition-colors"
        >
          Reject (no)
        </button>
        <form onSubmit={handleSubmit} className="flex-1 min-w-[200px] flex items-center gap-2">
          <input
            type="text"
            placeholder="Type custom reply / answer..."
            value={customAnswer}
            onChange={(e) => setCustomAnswer(e.target.value)}
            className="flex-1 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
          />
          <button
            type="submit"
            className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white transition-colors"
          >
            Send
          </button>
        </form>
      </div>
      {respondStatus && <p className="text-[11px] text-emerald-400 mt-2 font-mono">✓ {respondStatus}</p>}
    </div>
  );
}
