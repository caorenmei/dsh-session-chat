// Type queries only: the Web loader expects a classic script, not ESM.
type GroupView = import('./port.js').GroupView
type ReadyView = Extract<GroupView,{status:'ready'}>
type GroupUiPort = import('./port.js').GroupUiPort
type OwnerCommand = import('./port.js').OwnerCommand
type Room = ReadyView['rooms'][number]
type PanelItem = Extract<ReadyView['panel'],{groups:unknown}>['groups'][number]
type Listener = () => void
type Choice = {id:string;label:string}
type PendingDialog = {view:ReadyView;groupId?:string;type:OwnerCommand['type'];choices?:Choice[];value?:string;deliveryId?:string;requestId?:string}
interface GroupScope {
  effect(setup: () => Listener): void
  provide(name:'groupUi', service:GroupUiPort): void
  uiWorkspace: {openSession(id:string):Promise<void>}
}
interface GroupReact {
  createElement(type:string | Function, props?:object | null, ...children:unknown[]):object
  useState<T>(value:T):[T,(next:T) => void]
  useLayoutEffect(effect:() => void | Listener, deps:unknown[]):void
  useRef<T>(value:T):{current:T}
  useSyncExternalStore<T>(subscribe:(listener:Listener) => Listener, read:() => T):T
}
interface Window {
  __ModuleLoader__: {load(entry:{id:string; factory(require:(name:'react') => GroupReact):object}):void}
}

window.__ModuleLoader__.load({
  id: '@dsh-groups/plugin',
  factory(require) {
    const copy = {
      inbox:['Private threads','私信会话'], refresh:['Refresh','刷新'], close:['Close','关闭'],
      noPrivate:['No private messages','暂无私信'], replyTo:['Reply to','回复'],
      recipients:['Choose @ members below. Leave empty for the administrator.','在下方选择 @ 成员，不选则由管理员处理。'],
      one:['Choose one recipient','请选择一位收件人'], reset:['Clear recipients','清空收件人'],
      stale:['Recipients changed. Clear and select again.','收件人已变化，请清空后重新选择。'],
      invalid:['Use the member picker for @ mentions.','请通过成员列表选择 @ 对象。'],
      progress:['Dispatch progress','派发进度'],cancelTask:['Cancel task','取消任务'],
      retry:['Retry attempt','重新执行'],retryNote:['Retrying may repeat external actions even if no result arrived. Confirm this risk to continue.',
        '即使没有收到结果，重新执行也可能重复外部操作。确认接受此风险后继续。'],
      memory:['Memory','记忆'],groupMemory:['Group memory','群记忆'],correctMemory:['Save correction','保存纠错'],
      readMemory:['Read memory','读取记忆'],absent:['File absent','文件不存在'],audit:['Recent audit','最近审计'],
      committed:['Committed','已写入'],intent:['Intent','写入意向'],reads:['Memory read set','记忆读取记录'],
      attempts:['Delivery attempts','投递记录'],retryOf:['Retry of','重做来源'],
      memoryError:['Unavailable or changed. Read again before correcting.','不可用或版本已变化，请重新读取后纠错。'],
      deleteAdmin:['Delete administrator session','永久删除管理员会话'],
      deleteAdminNote:['Permanently delete the administrator session and DSH descendants. The group remains awaiting rebind.','永久删除管理员会话及其 DSH 子会话，群保留并进入待重绑。'],
      cleanup:['Retry cleanup','重试清理'], wake:['Retry pending hints','重试待发送提示'],
      private:['Private message','私信'], submit:['Send','发送'],
      message:['Message','消息'], queued:['Queued','排队中'], notified:['Hint sent','已发送领取提示'],
      handoff_unknown:['Handoff unknown','提示投递结果未知'], claimed:['Claimed','已领取'],
      succeeded:['Succeeded','已完成'], failed:['Failed','失败'], cancelled:['Cancelled','已取消'],
      groups: ['Groups','群组'], sessions: ['Directory sessions','目录会话'], room: ['Chat room','群聊室'],
      members: ['Members','成员'], create: ['Create group','创建群组'], add: ['Add member','添加成员'],
      remove: ['Remove','移除'], pause: ['Pause','暂停'], resume: ['Resume','恢复'],
      rebind: ['Create and bind a new administrator','新建并绑定管理员'], delete: ['Delete group','删除群组'],
      pending: ['Cleanup pending','待清理'], complete: ['Cleanup complete','已清理'],
      active: ['Active','运行中'], paused: ['Paused','已暂停'], deleted: ['Deleted','已删除'],
      pending_rebind: ['Awaiting administrator','待重绑管理员'], unknown: ['Unknown','未知'],
      conflict: ['Conflict','冲突'], unverified: ['Unverified','待验证'],
      admin: ['Administrator','管理员'], member: ['Member','成员'], none: ['Not a member','非成员'],
      lit: ['Verified member','已点亮'], unlit: ['Discovery only','未点亮'],
      switch: ['Switch session','切换会话'], cancel: ['Cancel','取消'], confirm: ['Confirm','确认'],
      warning: ['Switching only changes the view. An unlit session gains no rights. You won’t join a group or send a message.',
        '仅切换查看。未点亮会话不会获得群权限，不会入群或发送消息。'],
      lost: ['Group access is no longer verified. The tab closed.','群身份已失效或无法验证，已关闭群组页。'],
      empty: ['No groups yet','还没有群组'], quiet: ['No public messages','暂无公开消息'],
      noSessions: ['No associated sessions','暂无关联会话'],
      noMember: ['No eligible ordinary member in this directory. The room is still available.',
        '规范目录内没有合格的普通成员，仍可查看群聊室。'],
      loading: ['Loading groups…','正在加载群组…'], error: ['Groups unavailable. Try again later.','群组暂不可用，请稍后重试。'],
      send: ['Send publicly','公开发送'], draft: ['Public message','公开消息'], owner: ['Owner','所有者'],
      readOnly: ['Sending is suspended. History is available.','暂停发送，可查看历史。'],
      manage: ['Room and management','群聊与管理'], enter: ['Open newest member','打开最新成员会话'],
      help: ['Select a group to open its newest eligible member. Use Room and management to stay here.',
        '选择群组可打开最新有效普通成员会话。选择“群聊与管理”可留在本页。'],
      deleteNote: ['Deleting a group ends access and removes group memory, keeping sessions. Deleting only the administrator session leaves the group awaiting rebind.',
        '删群将终止访问并删除群记忆，保留会话。仅永久删除管理员会话会使群进入待重绑状态。'],
      rebindNote: ['Create a new administrator in the original directory. Existing sessions cannot be promoted.',
        '在原规范目录新建管理员，不提升已有会话。'],
      unreachable: ['Directory unreachable','目录不可达'], unreadable: ['Cannot read identity','无法读取身份'],
      missing_key: ['Missing key','缺少密钥'], missing_record: ['Missing record','缺少记录'],
      invalid_signature: ['Invalid signature','签名无效'], revision_mismatch: ['Revision mismatch','修订不一致'],
      location_mismatch: ['Location mismatch','位置不一致'], session_unknown: ['Session unavailable','会话状态未知'],
      binding_mismatch: ['Binding mismatch','绑定不一致'],
    }
    const styles = `
.dsg-panel,.dsg-dialog,.dsg-pane{--accent:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);font:14px/1.55 system-ui;overflow-wrap:anywhere;padding:20px;box-sizing:border-box}
.dsg-panel{height:100%;overflow:auto;container-type:inline-size;padding:clamp(16px,4vw,52px)}
.dsg-panel h1,.dsg-panel h2,.dsg-pane h2{margin:0;font-weight:600}
.dsg-panel h2,.dsg-pane h2,.dsg-dialog h2{font-size:17px}
.dsg-panel p,.dsg-pane p{color:var(--dsw-alias-label-secondary)}
.dsg-grid{display:grid;grid-template-columns:minmax(160px,1fr) minmax(0,2.5fr) minmax(190px,1fr);gap:24px;margin-block:24px}
.dsg-card{border:1px solid color-mix(in srgb,currentColor 16%,transparent);border-radius:14px;padding:16px;min-width:0}
.dsg-line{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin:8px 0}
.dsg-stack{display:grid;gap:10px;align-content:start;min-width:0}
.dsg-btn,.dsg-panel textarea,.dsg-panel select,.dsg-dialog select{font:inherit;color:inherit;background:var(--dsw-alias-interactive-bg-hover);border:1px solid transparent;border-radius:9px;padding:7px 11px;max-width:100%;white-space:normal}
.dsg-panel summary{cursor:pointer;font-weight:600;padding:8px 0}
.dsg-panel form{min-width:0;grid-template-columns:minmax(0,1fr);display:grid;gap:10px;justify-items:start}
.dsg-btn,.dsg-icon{cursor:pointer}
.dsg-btn:hover,.dsg-btn[aria-pressed=true]{color:var(--dsw-alias-state-business-primary);border-color:currentColor}
.dsg-btn:focus-visible,.dsg-icon:focus-visible,.dsg-dialog select:focus-visible,.dsg-panel textarea:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}
.dsg-icon{position:relative;display:inline-flex;align-items:center;gap:6px;padding:0;background:none;border:0;color:var(--dsw-alias-label-secondary)}
.dsg-btn .dsg-icon small{position:static;border-radius:8px;padding:3px}
.dsg-panel nav .dsg-btn[aria-label]{background:transparent;color:var(--dsw-alias-label-secondary);font-size:13px;padding:2px}
.dsg-card form{display:grid;justify-items:end;gap:8px;margin-top:24px}
.dsg-card button[type=submit]{background:var(--accent);color:var(--dsw-alias-bg-base)}
.dsg-panel article p,.dsg-dialog .dsg-card p{white-space:pre-wrap}
.dsg-panel label.dsg-line{flex-wrap:nowrap;cursor:pointer;align-items:baseline}
.dsg-panel label small{display:block;color:var(--dsw-alias-label-secondary)}
.dsg-panel form [role=alert]{justify-self:start}
.dsg-icon[data-icon=lit],.dsg-btn[data-icon=lit]{color:var(--dsw-alias-state-business-primary)}
.dsg-icon small{position:absolute;right:-3px;top:-6px;font:bold 10px system-ui;background:var(--dsw-alias-bg-base)}
.dsg-dialog{width:min(430px,90vw);border:none;border-radius:16px;text-align:start;white-space:normal}
.dsg-dialog::backdrop{background:rgb(0 0 0 / .35)}
.dsg-panel textarea{width:100%;box-sizing:border-box;resize:vertical}
.dsg-toggle{display:none}
@container(max-width:760px){.dsg-grid{grid-template-columns:minmax(0,1fr)}.dsg-toggle{display:block}.dsg-folded{display:none}}
@media (max-width:1000px){.dsg-grid{grid-template-columns:minmax(0,1fr)}.dsg-toggle{display:block}.dsg-folded{display:none}}
`
    const available = (state:string) => ['active','paused','pending_rebind'].includes(state)
    function verified(identity: {role:string; state:string; evidence:string}) {
      return identity?.evidence === 'file_and_host_verified' && available(identity.state) &&
        (identity.role === 'member' || (identity.role === 'admin' && identity.state !== 'pending_rebind'))
    }
    function paneFor(snapshot:GroupView, sessionId:string) {
      if (snapshot.status !== 'ready') return
      const pane = snapshot.panes?.find(row => row.sessionId === sessionId)
      if (sessionId && pane?.visible === true &&
          pane.groups.length && pane.groups.every(row => verified(row.identity))) return pane
    }
    function canOpen(snapshot:GroupView, group:PanelItem, sessionId:string) {
      return paneFor(snapshot, sessionId)?.groups.some(row => row.groupId === group.groupId &&
        row.identity.role === 'member' && row.identity.state === group.state)
    }

    function connect(scope:GroupScope) {
      let state:GroupView = {status:'loading'}, last:string | undefined, active = true, serial = 0, busy = false
      let retry:{key:string;requestId:string} | undefined, navigating:Promise<unknown> | undefined
      const lifetime = new AbortController()
      const changes = new Set<Listener>()
      function freeze<T>(value:T):T {
        if (value && typeof value === 'object') {
          Object.values(value).forEach(freeze)
          Object.freeze(value)
        }
        return value
      }
      function replace(view:GroupView) {
        const text = JSON.stringify(view)
        if (!active || last === text) return
        last = text
        state = freeze(view)
        changes.forEach(fn => fn())
      }
      async function refresh(command:(OwnerCommand & {revision?:number;requestId:string}) | null = null) {
        const ticket = ++serial
        try {
          const response = await fetch('/dsh-groups/v04',{method:'POST',credentials:'same-origin',
            headers:{'Content-Type':'application/json'},body:JSON.stringify(command),signal:AbortSignal.any([lifetime.signal,AbortSignal.timeout(12000)])})
          if (!response.ok) throw Error('Unavailable')
          const view = await response.json()
          if (!active || ticket !== serial) throw Error('Expired')
          if (view.reply) return view.reply
          replace(view)
          if (!command) return ticket
        } catch (error) {
          if (ticket === serial && !command) replace({status:'error'})
          if (command) throw error
        }
      }
      scope.provide('groupUi',{
        getSnapshot:() => state,
        subscribe(fn) { changes.add(fn); return () => changes.delete(fn) },
        async navigate(id,groupId) {
          if (!active || busy || state.status !== 'ready' || !state.directory?.some(d => d.target.sessionId === id &&
              d.target.groups.some(g => g.groupId === groupId))) return
          const expected = state, started = performance.now()
          const pending = navigating = refresh()
          const ticket = await pending
          if (pending === navigating) navigating = undefined
          if (active && !busy && ticket === serial && state === expected && performance.now()-started < 3000)
            try { await scope.uiWorkspace.openSession(id) }
            catch { if (state === expected) replace({status:'error'}) }
        },
        async ownerCommand(c:OwnerCommand) {
          if (busy || !active || state.status !== 'ready') throw Error('Unavailable')
          busy = true
          const args = {...c,...(c.type === 'create' ? {} : {revision:state.revisions[c.groupId]})}
          const key = JSON.stringify(args)
          if (retry?.key !== key) retry = {key,requestId:crypto.randomUUID()}
          try {
            const reply = await refresh({...args,requestId:c.type === 'retry' ? c.requestId : retry.requestId})
            retry = undefined
            return reply
          }
          finally { busy = false }
        }
      })
      scope.effect(() => {
        let timer:number | undefined
        async function poll() {
          if (!busy && !navigating) await refresh()
          if (active) timer = setTimeout(poll,1500)
        }
        poll()
        return () => { active = false; ++serial; lifetime.abort(); clearTimeout(timer)
          state = {status:'error'}
          changes.forEach(fn => fn())
          changes.clear() }
      })
    }

    function mount(ctx) {
      const { createElement: h, useState, useLayoutEffect, useRef, useSyncExternalStore } = require('react')
      const id = 'dshGroups'
      const offline:GroupView = { status: 'error' }
      const listeners = new Set<Listener>()
      const lossListeners = new Set<(id:string) => void>()
      let port:GroupUiPort | undefined
      const read = () => port?.getSnapshot() ?? offline
      const subscribe = (fn:Listener) => { listeners.add(fn); return () => listeners.delete(fn) }
      const notify = () => listeners.forEach(fn => fn())
      ctx.inject(['groupUi'], scope => {
        scope.effect(() => {
          const service:GroupUiPort = scope.groupUi
          port = service
          const stop = service.subscribe(notify)
          notify()
          return () => { port = undefined; stop(); notify() }
        })
      })
      const useView = () => useSyncExternalStore(subscribe, read)
      const t = key => copy[key]?.[/^zh/i.test(read().locale || document.documentElement.lang || navigator.language) ? 1 : 0]
      const button = (label:unknown, onClick:(event:MouseEvent) => void, props?:object) => h('button', { type:'button', className:'dsg-btn', onClick, ...props }, label)
      const line = (...children:unknown[]) => h('div', { className:'dsg-line' }, ...children)
      const note = key => h('p', { role:key === 'error' ? 'alert' : 'status' }, t(key))
      function Glyph({ size = 16 }) {
        return h('svg', { width:size, height:size, viewBox:'0 0 24 24', fill:'none', stroke:'currentColor',
          strokeWidth:2, 'aria-hidden':true }, h('circle',{ cx:9, cy:8, r:4 }),
          h('path',{ d:'M2 21v-2a7 6 0 0 1 14 0v2M16 4a4 4 0 0 1 0 8m2 2q4 1 4 7' }))
      }
      function Dialog({ title, children, cancel, confirm, refresh }) {
        const ref = useRef<HTMLDialogElement | null>(null)
        useLayoutEffect(() => {
          const dialog = ref.current!
          const previous = document.activeElement
          dialog.showModal()
          dialog.querySelector('button')?.focus()
          return () => { dialog.close(); if (previous && 'focus' in previous && typeof previous.focus === 'function') previous.focus() }
        }, [])
        return h('dialog', { ref, className:'dsg-dialog', 'aria-label':title,
          onClick:e => e.stopPropagation(), onCancel:e => { e.preventDefault(); cancel() } },
          h('h2',null,title), children, refresh ? line(button(t('close'),cancel),button(t('refresh'),refresh))
            : line(button(t('cancel'),cancel),button(t('confirm'),confirm)))
      }
      function SessionEntry({ sessionId, expanded }) {
        const view = useView()
        const [request, setRequest] = useState<{view:GroupView;groupId:string;expires:number} | null>(null)
        useLayoutEffect(() => { setRequest(null) },[view])
        if (view.status !== 'ready') return null
        const dto = view.directory?.find(item => item.target.sessionId === sessionId)
        if (!dto || !dto.viewOnly || dto.grantsMembership !== false ||
            !dto.requiresConfirmation || !dto.target.groups.some(row => row.groupId === dto.selectedGroupId)) return null
        const { targetName, target:{ icon, groups } } = dto
        const label = [t('switch'),targetName,sessionId,t(icon),groups.length].join(' · ')
        const cancel = () => setRequest(null)
        return h('span',null,button(lineIcon(), event => {
          event.stopPropagation()
          if (read() === view) setRequest({ view, groupId:dto.selectedGroupId, expires:Date.now()+60000 })
        }, { 'data-session':sessionId,className:expanded ? 'dsg-btn' : 'dsg-icon', 'data-icon':icon, title:label, 'aria-label':label }),
        request?.view === view && h(Dialog,{ title:t('switch') + ' · ' + targetName + ' · ' + sessionId, cancel, confirm() {
          cancel()
          if (read() === view && Date.now() < request.expires) port?.navigate(sessionId, request.groupId)
        } }, h('div',null,
          h('select',{ 'aria-label':t('groups'), value:request.groupId,
            onChange:e => setRequest({ ...request, groupId:e.target.value }) },
          groups.map(({groupId}) => h('option',{key:groupId,value:groupId},groupId))),
          groups.map(({ groupId, identity:i }) => h('p',{key:groupId},
            [groupId,t(i.role),t(i.state),'reason' in i && t(i.reason)].filter(Boolean).join(' · '))),
          note('warning'))))
        function lineIcon() {
          const count = (icon === 'unknown' ? '?' : '') + (groups.length > 1 ? groups.length : '')
          return h('span',{className:'dsg-icon','data-icon':icon},h(Glyph),count && h('small',null,count),
            expanded && ' '+targetName+' · '+t(icon))
        }
      }
      function Header({ sessionId }) {
        const view = useView()
        const [lost,setLost] = useState<string | null>(null)
        useLayoutEffect(() => {
          const onLoss = target => { if (target === sessionId) setLost(target) }
          lossListeners.add(onLoss)
          return () => lossListeners.delete(onLoss)
        },[sessionId])
        if (!paneFor(view,sessionId)) return lost === sessionId ? note('lost') : null
        return button(t('groups'),() => {
          if (paneFor(read(),sessionId)) ctx.sidebarRight.openTab(id,{ params:{sessionId} })
        },{ 'data-dsg':'header','data-session':sessionId })
      }
      function MemberPane({ sessionId, useTabInfo }) {
        const { tab } = useTabInfo()
        const pane = paneFor(useView(),sessionId)
        useLayoutEffect(() => {
          if (!pane) {
            lossListeners.forEach(fn => fn(sessionId))
            tab.actions.close()
          }
        },[pane,sessionId,tab.actions])
        return pane ? h('section',{className:'dsg-pane','data-session':sessionId},h('h2',null,t('groups')),
          pane.groups.map(({groupId,identity}) => h('p',{key:groupId},groupId,' · ',t(identity.role),' · ',t(identity.state)))) : note('lost')
      }
      function Directory({ view }:{view:ReadyView}) {
        return h('section',null,h('h2',null,t('sessions')),
          view.issues?.map(reason => h('p',{key:reason,role:'status'},t('unknown'),' · ',t(reason))),
          view.directory.length ? line(view.directory.map(({target:{sessionId}}) =>
            h(SessionEntry,{ key:sessionId, sessionId, expanded:true }))) : note('noSessions'))
      }
      function Memory({groupId,detail,active}:{groupId:string;detail:Room;active:boolean}) {
        const [target,select] = useState('')
        const [file,show] = useState<import('./port.js').FileView | null>(null)
        const [busy,lock] = useState(false)
        const [failed,fail] = useState(false)
        const slot = target ? {kind:'member' as const,sessionId:target} : {kind:'group' as const}
        async function load(body?:string) {
          lock(true)
          fail(false)
          try {
            if (!port || (body !== undefined && !file)) throw Error('Unavailable')
            const input = body === undefined ? {type:'readMemory' as const} :
              {type:'correctMemory' as const,body,expectedRevision:file!.revision}
            show(await port.ownerCommand({groupId,...slot,...input}))
          } catch { fail(true) }
          finally { lock(false) }
        }
        return h('details',null,h('summary',null,t('memory')),
          line(h('select',{value:target,disabled:busy,'aria-label':t('memory'),
            onChange:e => { select(e.target.value); show(null); fail(false) }},
            h('option',{value:''},t('groupMemory')),detail.members.map(m =>
              h('option',{key:m.sessionId,value:m.sessionId},m.name+' · '+m.sessionId))),
          button(t('readMemory'),() => load(),{disabled:busy})),
          failed && note('memoryError'),
          file && h('form',{key:file.revision ?? 'absent',onSubmit:e => {
            e.preventDefault()
            if (active && !busy) load(e.currentTarget.elements.correction.value)
          }},
          h('small',null,file.revision ? [t(file.role || 'unknown'),file.revision,file.contentHash].join(' · ') : t('absent')),
          h('textarea',{name:'correction','aria-label':t('memory'),rows:5,defaultValue:file.body ?? '',
            readOnly:!active || busy,required:true}),
          active && h('button',{className:'dsg-btn',disabled:busy,type:'submit'},t('correctMemory')),
          h('h3',null,t('audit')),file.audit.map(a => h('p',{key:a.seq},
            [a.timestamp,t(a.role),t(a.phase),a.revision].join(' · ')))))
      }
      function PrivateInbox({groupId,members}:{groupId:string;members:Room['members']}) {
        const [threads,show] = useState<import('./port.js').PrivateThread[] | null>(null)
        const [failed,fail] = useState(false)
        const ticket = useRef(0)
        async function load() {
          const current = ++ticket.current
          fail(false)
          try {
            if (!port) throw Error('Unavailable')
            const data = await port.ownerCommand({type:'readPrivate',groupId})
            if (data.groupId !== groupId || !Array.isArray(data.threads)) throw Error()
            if (ticket.current === current) show(data.threads)
          } catch {
            if (ticket.current === current) { show(null); fail(true) }
          }
        }
        return h('section',null,button(t('inbox'),load),failed && note('error'),
          threads && h(Dialog,{title:t('inbox'),refresh:load,cancel:() => { ticket.current++; show(null) }},
            h('div',null,threads.length ? threads.map(({sessionId,messageId,body,replies}) =>
              h('section',{key:messageId,className:'dsg-card'},
                h('strong',null,members.find(m => m.sessionId === sessionId)?.name,' · ',sessionId),
                h('p',null,t('owner'),' · ',body),
                replies.map(r => h('p',{key:r.messageId},members.find(m => m.sessionId === sessionId)?.name ?? sessionId,' · ',r.body)))) : note('noPrivate'))))
      }
      function Composer({groupId,members,revision,command,live}) {
        const [privateMode,changeMode] = useState(false)
        const [targets,select] = useState<string[]>([])
        const [version,pin] = useState<number | null>(null)
        const [error,report] = useState<'one' | 'invalid' | null>(null)
        const stale = targets.length > 0 && (version !== revision ||
          targets.some(id => !members.some(m => m.sessionId === id)))
        function choose(ids:string[]) { select(ids); pin(revision); report(null) }
        return h('form',{onSubmit:async e => {
          e.preventDefault()
          const field = e.currentTarget.elements.body
          const body = field.value
          if (stale || !body.trim()) return
          if (privateMode && targets.length !== 1) return report('one')
          if (!privateMode && /(?:^|\s)@\S/u.test(body)) return report('invalid')
          report(null)
          const route = privateMode ? {privateTo:targets[0]} : targets.length ? {mentions:targets} : {}
          if (await command('send',{groupId,body,...route}) && field.value === body) field.value = ''
        }},live && h('div',{style:{width:'100%'}},
          line(...[false,true].map(mode => button(t(mode?'private':'draft'),() => {
            if (mode !== privateMode) { changeMode(mode); choose([]) }
          },{'aria-pressed':privateMode === mode}))),
          note(privateMode?'one':'recipients'),
          members.map(({sessionId,name,role}) => h('label',{key:sessionId,className:'dsg-line',title:sessionId},
            h('input',{type:privateMode?'radio':'checkbox',name:'targetSession',value:sessionId,
              disabled:stale,checked:targets.includes(sessionId),onChange:e => choose(privateMode?[sessionId]:
                e.target.checked?[...targets,sessionId]:targets.filter(id => id !== sessionId))}),
            h('span',null,(privateMode?'':'@ ')+name+' · '+t(role),h('small',null,sessionId)))),
          targets.length > 0 && button(t('reset'),() => choose([]))),
          (stale || error) && h('strong',{role:'alert'},t(stale?'stale':error)),
          h('textarea',{name:'body',required:true,'aria-label':t('message'),placeholder:t('message')}),
          h('button',{type:'submit',disabled:stale,className:'dsg-btn'},t(live?'submit':'send')))
      }
      function GroupPanel() {
        const view = useView()
        const [selected, select] = useState<string | null>(null)
        const [expanded, toggle] = useState(false)
        const [pending, ask] = useState<PendingDialog | null>(null)
        useLayoutEffect(() => { ask(null) },[view])
        const [status, report] = useState<'loading' | 'error' | null>(null)
        const busy = useRef(false)
        if (view.status !== 'ready' || !view.panel) return h('main',{className:'dsg-panel'},
          line(h('h1',null,t('groups')),false),note(view.status === 'loading' ? 'loading' : 'error'))
        const groups = 'groups' in view.panel ? view.panel.groups : []
        const group = groups.find(item => item.groupId === selected) || groups[0]
        const groupId = group?.groupId
        const detail = view.rooms?.find(room => room.groupId === groupId)
        const picker = (type:'add'|'create',choices:Choice[]) => {
          if (!choices.length) return report('error')
          ask({view,type,groupId,choices,value:choices[0].id})
        }
        async function command(type:OwnerCommand['type'], args:object = {}) {
          if (busy.current || read() !== view || !port) return
          busy.current = true
          report('loading')
          try {
            await port.ownerCommand({ type, ...args } as OwnerCommand)
            report(null)
            return true
          } catch { report('error') }
          finally { busy.current = false }
        }
        function enter(item:PanelItem) {
          if (read() !== view) return
          select(item.groupId)
          const target = 'defaultView' in item ? item.defaultView : undefined
          if (target?.view === 'ordinary_member' && canOpen(view,item,target.sessionId))
            port?.navigate(target.sessionId,item.groupId)
        }
        const action = (type:OwnerCommand['type']) => {
          return button(t(type), () => type === 'add' && view.sessions
            ? picker(type,view.sessions.filter(s => !detail?.members.some(m => m.sessionId === s.sessionId))
              .map(s => ({id:s.sessionId,label:s.name+' · '+s.sessionId})))
            : ['delete','deleteAdmin','rebind'].includes(type)
            ? ask({view,type,groupId}) : command(type,{groupId}))
        }
        const management = (detail:Room,group:Extract<PanelItem,{roomAvailable:true}>) => {
          return h('aside',{ className:'dsg-stack dsg-card'+(expanded ? '' : ' dsg-folded') },
            h('h2',null,t('members')),
            detail.members.map(({sessionId,name,role}) => h('div',{key:sessionId},
              role === 'member' && canOpen(view,group,sessionId)
                ? button(name,() => { if (read() === view) port?.navigate(sessionId,groupId) }) : name,
              ' · ',t(role),
              role === 'member' && group.state === 'active' &&
                button(t('remove'),() => command('remove',{groupId,sessionId}),{'aria-label':t('remove')+' '+name}))),
            group.state === 'active' && action('add'),
            action(({ active:'pause', paused:'resume', pending_rebind:'rebind' } as const)[group.state]),
            view.sessions && group.state !== 'pending_rebind' && action('deleteAdmin'),
            action('delete'))
        }
        const workflows = (detail:Room) => {
          const {attempts=[],batches=[]} = detail
          const active = group.state === 'active'
          const retry = (a:typeof attempts[number]) => active && ['failed','unknown'].includes(a.status) &&
            !attempts.some(b => b.retryOf === a.deliveryId) && button(t('retry'),async () => {
              const {deliveryId} = a
              try {
                if (!port) throw Error('Unavailable')
                const {requestId} = await port.ownerCommand({type:'prepareRetry',groupId,deliveryId})
                if (read() === view) ask({type:'retry',view,groupId,deliveryId,requestId})
              } catch { report('error') }
            })
          return h('section',{className:'dsg-stack',style:{overflowWrap:'anywhere'}},
            batches.map(({batchId,tasks}) => h('div',{key:batchId},
              h('h3',null,t('progress')+' · '+batchId),
              tasks.map(task => {
                const a = attempts.find(a => a.deliveryId === task.deliveryId)
                if (!a) return note('error')
                return h('div',{key:task.taskId},line(h('span',null,a.sessionId),h('strong',null,t(task.status)),
                  task.status === 'queued' && button(t('cancelTask'),() => command('cancelTask',
                    {groupId,batchId,taskId:task.taskId,deliveryId:task.deliveryId})),retry(a)),
                  h('small',null,task.taskId+' · '+task.deliveryId))
              }))),
            attempts.length > 0 && h('details',null,h('summary',null,t('attempts')),
              attempts.map(a => h('div',{key:a.deliveryId},
                line(a.deliveryId,t(a.status),!a.taskId && retry(a)),
                a.retryOf && h('small',null,t('retryOf')+' · '+a.retryOf),
                a.reads.map(r => h('p',{key:r.kind},[t('reads'),t(r.kind==='group'?'groupMemory':'member'),
                  r.revision ?? t('absent'),r.contentHash].filter(Boolean).join(' · ')))))),
            h(Memory,{groupId,detail,active,key:JSON.stringify([groupId,view.revisions[groupId],detail.members])}))
        }
        const room = () => {
          if (!group) return note('empty')
          if (group.state === 'deleted') return line(note(group.cleanup),view.sessions && group.cleanup === 'pending' && action('cleanup'))
          if (!available(group.state) || 'reason' in group) return note('reason' in group ? group.reason : 'error')
          if (!group.roomAvailable || !group.managementAvailable || !detail) return note('error')
          const messages = detail.messages.filter(row => row.groupId === groupId && row.visibility === 'public')
          return h('div',{className:'dsg-card',key:groupId},
            h('article',null,h('h2',null,groupId,' · ',t('room')),
            group.defaultView.view === 'room' ? note('noMember') :
              canOpen(view,group,group.defaultView.sessionId) ? button(t('enter'),() => enter(group)) : note('unverified'),
            messages.length ? messages.map(row => h('p',{key:row.messageId},
              row.parentMessageId && h('small',null,t('replyTo'),' · ',
                messages.find(m => m.messageId === row.parentMessageId)?.body.slice(0,60),' ↩ '),
              row.mentions?.map(id => h('small',{key:id},'@'+(detail.members.find(m => m.sessionId === id)?.name ?? id)+' ')),
              h('strong',null,row.sender.kind === 'owner' ? t('owner') :
                detail.members.find(m => row.sender.kind === 'session' && m.sessionId === row.sender.sessionId)?.name ?? row.sender.sessionId),' ',row.body)) : note('quiet')),
            detail.deliveries?.length > 0 && line(detail.deliveries.map(t).join(' · '),
              group.state === 'active' && detail.deliveries.some(d => ['queued','notified','handoff_unknown'].includes(d)) && action('wake')),
            group.state === 'active' ? h(Composer,{groupId,members:detail.members,command,
              revision:view.revisions?.[groupId],live:!!view.sessions}) : note('readOnly'),
            view.sessions && h(PrivateInbox,{groupId,members:detail.members,key:groupId+'-'+view.revisions[groupId]}),
            detail.attempts && workflows(detail),
            button(t('members'),() => toggle(!expanded),{className:'dsg-btn dsg-toggle','aria-expanded':expanded}))
        }
        return h('main',{className:'dsg-panel'},
          line(h('h1',null,t('groups')),button(t('create'),() => view.workspaces
            ? picker('create',view.workspaces.map(w => ({id:w.id,label:w.path}))) : command('create'))),
            h('div',null,status && note(status),note('help'),
              h('div',{className:'dsg-grid'},
                h('nav',{className:'dsg-stack','aria-label':t('groups')},groups.map(item =>
                  h('div',{key:item.groupId,className:'dsg-stack'},
                    button(item.groupId+' · '+t(item.state),() => enter(item),{'aria-pressed':group === item}),
                    available(item.state) && button(t('manage'),() => select(item.groupId),
                      {'aria-label':t('manage')+' · '+item.groupId})))),
                room(),detail && available(group?.state) && 'managementAvailable' in group && group.managementAvailable && group.roomAvailable && management(detail,group)),
              h(Directory,{view}),
              pending?.view === view && pending.groupId === groupId && h(Dialog,{
                title:t(pending.type)+(groupId?' · '+groupId:''), cancel:() => ask(null),
                confirm:() => { ask(null); command(pending.type,pending.type === 'create' ? {workspaceId:pending.value}
                  : pending.type === 'retry' ? {groupId,deliveryId:pending.deliveryId,requestId:pending.requestId,sideEffectsAcknowledged:true}
                  : pending.type === 'add' ? {groupId,sessionId:pending.value} : {groupId,...(view.sessions && {confirmed:true})}) }
              },pending.choices ? h('select',{value:pending.value,onChange:e => ask({...pending,value:e.target.value})},
                pending.choices.map(c => h('option',{key:c.id,value:c.id},c.label))) : pending.type === 'retry' ? h('div',null,pending.deliveryId,note('retryNote')) : note(pending.type+'Note'))))
      }

      ctx.effect(() => {
        const style = document.createElement('style')
        style.textContent = styles
        document.head.append(style)
        return () => style.remove()
      })
      ctx.effect(() => ctx.sidebarRightTabs.register({id,kind:id,title:() => t('groups')}))
      function slot(name, options, component) {
        ctx.slots.inject(name,() => ctx.slots.register({ name,...options },component))
      }
      slot('main',{key:id},GroupPanel)
      slot('sidebar.panellist',{id,order:15,label:() => t('groups')},Glyph)
      slot('sidebar.session.row.leading',{id,order:5},SessionEntry)
      slot('sidebar.right.pane.tab',{key:id},MemberPane)
      slot('conversation.session.header.utilities',{id,order:-4},Header)
    }

    return {
      inject: [],
      apply(ctx) {
        ctx.effect(() => {
          console.info('@dsh-groups/plugin client applied')
          return () => console.info('@dsh-groups/plugin client disposed')
        })
        if (ctx.provide) ctx.inject(['uiWorkspace'],connect)
        ctx.inject?.(['slots','sidebarRight','sidebarRightTabs'],mount)
      },
    }
  },
})
