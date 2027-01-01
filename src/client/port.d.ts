import type {
  GroupPanel, MemberPane, PublicRoomEntry, SwitchConfirmation, GroupId, SessionId, BatchProgress,
} from '../../packages/contracts/index.js'

// UI integration boundary, never a source of authority. Host owns validation,
// current-owner checks, selection, scoped dialogs, and transaction results.
type Slot = {groupId:GroupId} & ({kind:'group'} | {kind:'member';sessionId:SessionId})
export type PrivateThread = {messageId:string;sessionId:SessionId;body:string;replies:Array<{messageId:string;body:string}>}
export type FileView = {body:string|null;revision:string|null;contentHash:string|null;role?:string
  audit:Array<{seq:number;role:string;phase:string;timestamp:string;revision:string}>}
type Attempt = {deliveryId:string;taskId?:string;batchId?:string;sessionId:SessionId;status:string;retryOf?:string
  reads:Array<{kind:'group'|'member';revision:string|null;contentHash?:string|null}>}
export type OwnerCommand =
  | {type:'readPrivate';groupId:GroupId}
  | (Slot & ({type:'readMemory'} | {type:'correctMemory';expectedRevision:string|null;body:string}))
  | {type:'cancelTask';groupId:GroupId;batchId:string;taskId:string;deliveryId:string}
  | {type:'prepareRetry';groupId:GroupId;deliveryId:string}
  | {type:'retry';groupId:GroupId;deliveryId:string;requestId:string;sideEffectsAcknowledged:true}
  | { type: 'create'; workspaceId: string }
  | { type: 'pause' | 'resume' | 'wake' | 'cleanup'; groupId: GroupId }
  | { type: 'rebind' | 'delete' | 'deleteAdmin'; groupId: GroupId; confirmed: true }
  | { type: 'add' | 'remove'; groupId: GroupId; sessionId: SessionId }
  | ({type:'send';groupId:GroupId;body:string} &
      ({privateTo:SessionId;mentions?:never} | {mentions?:SessionId[];privateTo?:never}))

export type GroupView = { locale?: string } & (
  | { status: 'loading' | 'error' }
  | {
      status: 'ready'
      instance: string
      panel: GroupPanel
      revisions: Record<string,number>
      workspaces: Array<{id:string; path:string}>
      sessions: Array<{sessionId:SessionId; name:string}>
      rooms: Array<{
        groupId: GroupId
        members: Array<{ sessionId: SessionId; name: string; role: 'member' | 'admin' }>
        messages: PublicRoomEntry[]
        deliveries: string[]
        attempts?: Attempt[]
        batches?: BatchProgress[]
      }>
      issues?: string[]
      directory: SwitchConfirmation[]
      panes: MemberPane[]
    }
)

// Cordis service groupUi. Immutable, referentially stable snapshot until
// synchronously replaced and notified (including revocation or loss).
export interface GroupUiPort {
  getSnapshot(): GroupView
  subscribe(listener: () => void): () => void
  navigate(sessionId: SessionId, groupId: GroupId): Promise<void>
  // The picker supplies a target. The Host rechecks eligibility on every command.
  ownerCommand(command: Extract<OwnerCommand,{type:'readPrivate'}>): Promise<{groupId:GroupId
    threads:PrivateThread[]}>
  ownerCommand(command: Extract<OwnerCommand,{type:'readMemory'|'correctMemory'}>): Promise<FileView>
  ownerCommand(command: Extract<OwnerCommand,{type:'prepareRetry'}>): Promise<{requestId:string}>
  ownerCommand(command: OwnerCommand): Promise<void>
}
