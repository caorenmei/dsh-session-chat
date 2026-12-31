import type {
  GroupPanel, MemberPane, PublicRoomEntry, SwitchConfirmation, GroupId, SessionId,
} from '../../packages/contracts/index.js'

// UI integration boundary, never a source of authority. Host owns validation,
// current-owner checks, selection, scoped dialogs, and transaction results.
export type OwnerCommand =
  | { type: 'create' } // choose canonical directory, create in group mode
  | { type: 'add' | 'pause' | 'resume' | 'rebind' | 'delete'; groupId: GroupId }
  | { type: 'remove'; groupId: GroupId; sessionId: SessionId }
  | { type: 'send'; groupId: GroupId; body: string }

export type GroupView = { locale?: string } & (
  | { status: 'loading' | 'error' }
  | {
      status: 'ready'
      panel: GroupPanel
      rooms: Array<{
        groupId: GroupId
        members: Array<{ sessionId: SessionId; name: string; role: 'member' | 'admin' }>
        messages: PublicRoomEntry[]
      }>
      directory: SwitchConfirmation[]
      panes: MemberPane[]
    }
)

// Cordis service groupUi. Immutable, referentially stable snapshot until
// synchronously replaced and notified (including revocation or loss).
export interface GroupUiPort {
  getSnapshot(): GroupView
  subscribe(listener: () => void): () => void
  navigate(sessionId: SessionId, groupId: GroupId): void
  // add starts the owner's session picker. Reject on any unsuccessful operation.
  ownerCommand(command: OwnerCommand): Promise<void>
}
