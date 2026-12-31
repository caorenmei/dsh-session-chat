import type {
  GroupPanel, MemberPane, PublicRoomEntry, SwitchConfirmation, GroupId, SessionId,
} from '../../packages/contracts/index.js'

// UI integration boundary, never a source of authority. Host owns validation,
// current-owner checks, selection, scoped dialogs, and transaction results.
export type OwnerCommand =
  | { type: 'create'; workspaceId: string }
  | { type: 'pause' | 'resume' | 'wake' | 'cleanup'; groupId: GroupId }
  | { type: 'rebind' | 'delete' | 'deleteAdmin'; groupId: GroupId; confirmed: true }
  | { type: 'add' | 'remove'; groupId: GroupId; sessionId: SessionId }
  | { type: 'send'; groupId: GroupId; body: string; privateTo?: SessionId; mentions?: SessionId[] }

export type GroupView = { locale?: string } & (
  | { status: 'loading' | 'error' }
  | {
      status: 'ready'
      panel: GroupPanel
      revisions: Record<string,number>
      workspaces: Array<{id:string; path:string}>
      sessions: Array<{sessionId:SessionId; name:string}>
      rooms: Array<{
        groupId: GroupId
        members: Array<{ sessionId: SessionId; name: string; role: 'member' | 'admin' }>
        messages: PublicRoomEntry[]
        deliveries: string[]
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
  // The picker supplies a target. The Host rechecks eligibility on every command.
  ownerCommand(command: OwnerCommand): Promise<void>
}
