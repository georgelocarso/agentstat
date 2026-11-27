import type { OfficeState, OfficeStation } from '@agentstat/shared';

export type OfficeBadgeTone = 'good' | 'warn' | 'bad' | 'muted' | 'unknown';

export function officeStateBadge(state: OfficeState): { label: OfficeState; tone: OfficeBadgeTone } {
  switch (state) {
    case 'Approval':
      return { label: state, tone: 'warn' };
    case 'Working':
    case 'Reviewing':
    case 'Collaborating':
      return { label: state, tone: 'good' };
    case 'Offline':
      return { label: state, tone: 'muted' };
    case 'Idle':
    case 'Unknown':
    default:
      return { label: state, tone: 'unknown' };
  }
}

export function officeStateLabel(station: OfficeStation): string {
  if (station.state === 'Idle') {
    return station.activity ? `Idle · ${station.activity}` : 'Idle · on a break';
  }
  return station.state;
}
