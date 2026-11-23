export type DraftState = 'PENDING_APPROVAL' | 'APPROVED' | 'PUBLISHED';
export type DraftEvent = 'approve' | 'edit' | 'publish';
export type Actor = 'user' | 'system' | 'agent';

export const TRANSITIONS: Record<DraftState, Partial<Record<DraftEvent, DraftState>>> = {
  PENDING_APPROVAL: { approve: 'APPROVED', edit: 'PENDING_APPROVAL' },
  APPROVED: { edit: 'PENDING_APPROVAL', publish: 'PUBLISHED' },
  PUBLISHED: {},
};

export const STATES = Object.keys(TRANSITIONS) as DraftState[];
export const EVENTS: DraftEvent[] = ['approve', 'edit', 'publish'];

export function nextState(state: DraftState, event: DraftEvent): DraftState | undefined {
  return TRANSITIONS[state][event];
}
