// Source-shipped classic script. Only mount when Web services are present.
window.__ModuleLoader__.load({
  id: '@dsh-groups/plugin',
  factory(require) {
    const copy = {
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
.dsg-btn,.dsg-panel textarea,.dsg-dialog select{font:inherit;color:inherit;background:var(--dsw-alias-interactive-bg-hover);border:1px solid transparent;border-radius:9px;padding:7px 11px;max-width:100%;white-space:normal}
.dsg-btn,.dsg-icon{cursor:pointer}
.dsg-btn:hover,.dsg-btn[aria-pressed=true]{color:var(--dsw-alias-state-business-primary);border-color:currentColor}
.dsg-btn:focus-visible,.dsg-icon:focus-visible,.dsg-dialog select:focus-visible,.dsg-panel textarea:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}
.dsg-icon{position:relative;display:inline-flex;align-items:center;gap:6px;padding:0;background:none;border:0;color:var(--dsw-alias-label-secondary)}
.dsg-btn .dsg-icon small{position:static;border-radius:8px;padding:3px}
.dsg-panel nav .dsg-btn[aria-label]{background:transparent;color:var(--dsw-alias-label-secondary);font-size:13px;padding:2px}
.dsg-panel article form{display:grid;justify-items:end;gap:8px;margin-top:24px}
.dsg-panel article button[type=submit]{background:var(--accent);color:var(--dsw-alias-bg-base)}
.dsg-panel article p{white-space:pre-wrap}
.dsg-icon[data-icon=lit],.dsg-btn[data-icon=lit]{color:var(--dsw-alias-state-business-primary)}
.dsg-icon small{position:absolute;right:-3px;top:-6px;font:bold 10px system-ui;background:var(--dsw-alias-bg-base)}
.dsg-dialog{width:min(430px,90vw);border:none;border-radius:16px;text-align:start;white-space:normal}
.dsg-dialog::backdrop{background:rgb(0 0 0 / .35)}
.dsg-panel textarea{width:100%;box-sizing:border-box;resize:vertical}
.dsg-toggle{display:none}
@container(max-width:760px){.dsg-grid{grid-template-columns:minmax(0,1fr)}.dsg-toggle{display:block}.dsg-folded{display:none}}
@media (max-width:1000px){.dsg-grid{grid-template-columns:minmax(0,1fr)}.dsg-toggle{display:block}.dsg-folded{display:none}}
`
    const available = state => ['active','paused','pending_rebind'].includes(state)
    function verified(identity) {
      return identity?.evidence === 'file_and_host_verified' && available(identity.state) &&
        (identity.role === 'member' || (identity.role === 'admin' && identity.state !== 'pending_rebind'))
    }
    function paneFor(snapshot, sessionId) {
      const pane = snapshot.panes?.find(row => row.sessionId === sessionId)
      if (snapshot.status === 'ready' && sessionId && pane?.visible === true &&
          pane.groups.length && pane.groups.every(row => verified(row.identity))) return pane
    }
    function canOpen(snapshot, group, sessionId) {
      return paneFor(snapshot, sessionId)?.groups.some(row => row.groupId === group.groupId &&
        row.identity.role === 'member' && row.identity.state === group.state)
    }

    function mount(ctx) {
      const { createElement: h, useState, useLayoutEffect, useRef, useSyncExternalStore } = require('react')
      const id = 'dshGroups'
      const offline = { status: 'error' }
      const listeners = new Set()
      const lossListeners = new Set()
      let port
      const read = () => port?.getSnapshot() ?? offline
      const subscribe = fn => { listeners.add(fn); return () => listeners.delete(fn) }
      const notify = () => listeners.forEach(fn => fn())
      ctx.inject(['groupUi'], scope => {
        scope.effect(() => {
          port = scope.groupUi
          const stop = port.subscribe(notify)
          notify()
          return () => { port = undefined; stop(); notify() }
        })
      })
      const useView = () => useSyncExternalStore(subscribe, read)
      const t = key => copy[key]?.[/^zh/i.test(read().locale || document.documentElement.lang || navigator.language) ? 1 : 0]
      const button = (label, onClick, props) => h('button', { type:'button', className:'dsg-btn', onClick, ...props }, label)
      const line = (...children) => h('div', { className:'dsg-line' }, ...children)
      const note = key => h('p', { role:key === 'error' ? 'alert' : 'status' }, t(key))
      function Glyph({ size = 16 }) {
        return h('svg', { width:size, height:size, viewBox:'0 0 24 24', fill:'none', stroke:'currentColor',
          strokeWidth:2, 'aria-hidden':true }, h('circle',{ cx:9, cy:8, r:4 }),
          h('path',{ d:'M2 21v-2a7 6 0 0 1 14 0v2M16 4a4 4 0 0 1 0 8m2 2q4 1 4 7' }))
      }
      function Dialog({ title, children, cancel, confirm }) {
        const ref = useRef(null)
        useLayoutEffect(() => {
          const dialog = ref.current
          const previous = document.activeElement
          dialog.showModal()
          dialog.querySelector('button').focus()
          return () => { dialog.close(); previous?.focus() }
        }, [])
        return h('dialog', { ref, className:'dsg-dialog', 'aria-label':title,
          onClick:e => e.stopPropagation(), onCancel:e => { e.preventDefault(); cancel() } },
          h('h2',null,title), children, line(button(t('cancel'),cancel),button(t('confirm'),confirm)))
      }
      function SessionEntry({ sessionId, expanded }) {
        const view = useView()
        const [request, setRequest] = useState(null)
        useLayoutEffect(() => { setRequest(null) },[view])
        const dto = view.directory?.find(item => item.target.sessionId === sessionId)
        if (view.status !== 'ready' || !dto || !dto.viewOnly || dto.grantsMembership !== false ||
            !dto.requiresConfirmation || !dto.target.groups.some(row => row.groupId === dto.selectedGroupId)) return null
        const { targetName, target:{ icon, groups } } = dto
        const label = [t('switch'),targetName,t(icon),groups.length].join(' · ')
        const cancel = () => setRequest(null)
        return h('span',null,button(lineIcon(), event => {
          event.stopPropagation()
          if (read() === view) setRequest({ view, groupId:dto.selectedGroupId })
        }, { className:expanded ? 'dsg-btn' : 'dsg-icon', 'data-icon':icon, title:label, 'aria-label':label }),
        request?.view === view && h(Dialog,{ title:t('switch') + ' · ' + targetName, cancel, confirm() {
          cancel()
          if (read() === view) port.navigate(sessionId, request.groupId)
        } }, h('div',null,
          h('select',{ 'aria-label':t('groups'), value:request.groupId,
            onChange:e => setRequest({ view, groupId:e.target.value }) },
          groups.map(({groupId}) => h('option',{key:groupId,value:groupId},groupId))),
          groups.map(({ groupId, identity:i }) => h('p',{key:groupId},
            [groupId,t(i.role),t(i.state),t(i.reason)].filter(Boolean).join(' · '))),
          note('warning'))))
        function lineIcon() {
          const count = (icon === 'unknown' ? '?' : '') + (groups.length > 1 ? groups.length : '')
          return h('span',{className:'dsg-icon','data-icon':icon},h(Glyph),count && h('small',null,count),
            expanded && ' '+targetName+' · '+t(icon))
        }
      }
      function Header({ sessionId }) {
        const view = useView()
        const [lost,setLost] = useState(null)
        useLayoutEffect(() => {
          const onLoss = target => { if (target === sessionId) setLost(target) }
          lossListeners.add(onLoss)
          return () => lossListeners.delete(onLoss)
        },[sessionId])
        if (!paneFor(view,sessionId)) return lost === sessionId ? note('lost') : null
        return button(t('groups'),() => {
          if (paneFor(read(),sessionId)) ctx.sidebarRight.openTab(id,{ params:{sessionId} })
        },{ 'data-dsg':'header' })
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
        return pane ? h('section',{className:'dsg-pane'},h('h2',null,t('groups')),
          pane.groups.map(({groupId,identity}) => h('p',{key:groupId},groupId,' · ',t(identity.role),' · ',t(identity.state)))) : note('lost')
      }
      function Directory({ view }) {
        return h('section',null,h('h2',null,t('sessions')),
          view.directory.length ? line(view.directory.map(({target:{sessionId}}) =>
            h(SessionEntry,{ key:sessionId, sessionId, expanded:true }))) : note('noSessions'))
      }
      function GroupPanel() {
        const view = useView()
        const [selected, select] = useState(null)
        const [expanded, toggle] = useState(false)
        const [pending, ask] = useState(null)
        useLayoutEffect(() => { ask(null) },[view])
        const [status, report] = useState(null)
        const busy = useRef(false)
        const groups = view.panel?.groups || []
        const group = groups.find(item => item.groupId === selected) || groups[0]
        const groupId = group?.groupId
        const detail = view.rooms?.find(room => room.groupId === groupId)
        const ready = view.status === 'ready' && view.panel
        async function command(type, args = {}) {
          if (busy.current || read() !== view || !ready) return
          busy.current = true
          report('loading')
          try {
            await port.ownerCommand({ type, ...args })
            report(null)
            return true
          } catch { report('error') }
          finally { busy.current = false }
        }
        function enter(item) {
          if (read() !== view) return
          select(item.groupId)
          const target = item.defaultView
          if (target?.view === 'ordinary_member' && canOpen(view,item,target.sessionId))
            port.navigate(target.sessionId,item.groupId)
        }
        function action(type) {
          return button(t(type), () => ['delete','rebind'].includes(type)
            ? ask({view,type,groupId}) : command(type,{groupId}))
        }
        function management() {
          return h('aside',{ className:'dsg-stack dsg-card'+(expanded ? '' : ' dsg-folded') },
            h('h2',null,t('members')),
            detail.members.map(({sessionId,name,role}) => h('div',{key:sessionId},
              role === 'member' && canOpen(view,group,sessionId)
                ? button(name,() => { if (read() === view) port.navigate(sessionId,groupId) }) : name,
              ' · ',t(role),
              role === 'member' && group.state === 'active' &&
                button(t('remove'),() => command('remove',{groupId,sessionId}),{'aria-label':t('remove')+' '+name}))),
            group.state === 'active' && action('add'),
            action({ active:'pause', paused:'resume', pending_rebind:'rebind' }[group.state]),
            action('delete'))
        }
        function room() {
          if (!group) return note('empty')
          if (group.state === 'deleted') return note(group.cleanup)
          if (!available(group.state)) return note(group.reason)
          if (!group.roomAvailable || !group.managementAvailable || !detail) return note('error')
          const messages = detail.messages.filter(row => row.groupId === groupId && row.visibility === 'public')
          return h('article',{className:'dsg-card',key:groupId},
            h('h2',null,groupId,' · ',t('room')),
            group.defaultView.view === 'room' ? note('noMember') :
              canOpen(view,group,group.defaultView.sessionId) ? button(t('enter'),() => enter(group)) : note('unverified'),
            messages.length ? messages.map(row => h('p',{key:row.messageId},
              h('strong',null,row.sender.kind === 'owner' ? t('owner') : row.sender.sessionId),' ',row.body)) : note('quiet'),
            group.state === 'active' ? h('form',{ onSubmit:async e => {
              e.preventDefault()
              const field = e.currentTarget.elements.body
              const body = field.value
              if (body.trim() && await command('send',{groupId,body}) && field.value === body) field.value = ''
            } },h('textarea',{ name:'body',required:true,'aria-label':t('draft'),placeholder:t('draft') }),
            h('button',{type:'submit',className:'dsg-btn'},t('send'))) : note('readOnly'),
            button(t('members'),() => toggle(!expanded),{className:'dsg-btn dsg-toggle','aria-expanded':expanded}))
        }
        return h('main',{className:'dsg-panel'},
          line(h('h1',null,t('groups')),ready && button(t('create'),() => command('create'))),
          !ready ? note(view.status === 'loading' ? 'loading' : 'error') :
            h('div',null,status && note(status),note('help'),
              h('div',{className:'dsg-grid'},
                h('nav',{className:'dsg-stack','aria-label':t('groups')},groups.map(item =>
                  h('div',{key:item.groupId,className:'dsg-stack'},
                    button(item.groupId+' · '+t(item.state),() => enter(item),{'aria-pressed':group === item}),
                    available(item.state) && button(t('manage'),() => select(item.groupId),
                      {'aria-label':t('manage')+' · '+item.groupId})))),
                room(),detail && available(group?.state) && group.managementAvailable && group.roomAvailable && management()),
              h(Directory,{view}),
              pending?.view === view && pending.groupId === groupId && h(Dialog,{
                title:t(pending.type)+' · '+groupId, cancel:() => ask(null),
                confirm:() => { ask(null); command(pending.type,{groupId}) }
              },note(pending.type+'Note'))))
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
        ctx.inject?.(['slots','sidebarRight','sidebarRightTabs'],mount)
      },
    }
  },
})
