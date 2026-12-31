import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { readFileSync } from 'node:fs'
import { is } from '../../packages/contracts/index.js'
import { fixture } from './fixture.mjs'

const ids = {member:'m',nonmember:'n',unknown:'u'}
const panel = 'main', header = 'conversation.session.header.utilities'
const pane = 'sidebar.right.pane.tab', leading = 'sidebar.session.row.leading'
const source = readFileSync(new URL('../../src/client/index.js',import.meta.url),'utf8')

// Render function components, preserving state per keyed occurrence. Browser
// tests exercise actual effects, native dialogs, focus and layout.
function setup(view = fixture(ids)) {
  const calls = [], slots = new Map(), hooks = new Map(), stops = []
  let plugin, tab, listener, current, cursor
  const react = {
    createElement(type,props,...children) {
      if (typeof type !== 'function') return {type,props:props || {},children}
      const key = type.name + (props?.key || '')
      if (!hooks.has(key)) hooks.set(key,[])
      const previous = [current,cursor]
      current = hooks.get(key)
      cursor = 0
      try { return type({...props,children:children[0]}) }
      finally { [current,cursor] = previous }
    },
    useSyncExternalStore:(_,read) => read(),
    useState(value) {
      const values = current, index = cursor++
      if (!(index in values)) values[index] = value
      return [values[index],next => { values[index] = next }]
    },
    useRef(value) { return react.useState({current:value})[0] },
    useLayoutEffect(fn) { if (current === hooks.get('MemberPane')) fn() },
  }
  const port = {
    getSnapshot:() => view,
    subscribe(fn) { listener = fn; return () => { listener = null } },
    navigate:(...args) => calls.push(['navigate',...args]),
    ownerCommand:async data => { calls.push(structuredClone(data)) },
  }
  const ctx = {
    groupUi:port,
    effect(start) { stops.push(start()) },
    inject(names,fn) { for (const name of names) assert.ok(ctx[name]); fn(ctx) },
    slots:{
      inject(name,fn) { stops.push(fn()) },
      register(options,component) {
        slots.set(options.name,{options,component})
        return () => slots.delete(options.name)
      },
    },
    sidebarRightTabs:{register(options) { tab = options; return () => { tab = null } }},
    sidebarRight:{openTab:(kind,{params}) => calls.push([kind,params.sessionId])},
  }
  const document = {head:{append(){}},createElement:() => ({remove(){}}),documentElement:{lang:'en'}}
  runInNewContext(source,{document,window:{__ModuleLoader__:{load(entry) {
    plugin = entry.factory(name => { assert.equal(name,'react'); return react })
  }}}})
  plugin.apply(ctx)
  function render(name = panel,sessionId = 'm') {
    const root = react.createElement(slots.get(name).component,{sessionId,
      useTabInfo:() => ({tab:{actions:{close:() => calls.push(['close',sessionId])}}})})
    const nodes = []
    function contents(node) {
      if (Array.isArray(node)) return node.map(contents).join(' ')
      if (typeof node !== 'object' || !node) return node || ''
      const text = contents(node.children).trim().replace(/\s+/g,' ')
      nodes.push({...node,text})
      return text
    }
    const text = contents(root)
    const find = type => nodes.filter(n => n.type === type)
    const click = label => {
      const item = find('button').find(n => n.text === label || n.props['aria-label'] === label)
      assert.ok(item,'missing '+label+' in '+text)
      return item.props.onClick({stopPropagation(){}})
    }
    return {text,find,click}
  }
  return {render,view,port,calls,slots,tab,update(next) { view = next; listener() },
    dispose() { stops.reverse().forEach(fn => fn()); assert.equal(listener,null); assert.equal(tab,null) }}
}

test('contract projections and complete DSH slot lifecycle', () => {
  const {view,slots,tab,dispose} = setup()
  assert.ok(is('GroupPanel',view.panel))
  for (const row of view.directory) assert.ok(is('SwitchConfirmation',row))
  for (const row of view.panes) assert.ok(is('MemberPane',row))
  assert.ok(is('PublicRoomEntry',view.rooms[0].messages[0]))
  assert.equal(slots.size,5)
  assert.equal(slots.get(panel).options.key,slots.get('sidebar.panellist').options.id)
  assert.equal(slots.get(pane).options.key,tab.id)
  dispose()
})

test('owner commands, admin protection, scoped public room and rejection', async () => {
  const {view,calls,render,port} = setup()
  view.rooms[0].messages.push({visibility:'private',groupId:'Atlas',body:'SECRET'},
    {visibility:'public',groupId:'Harbor',body:'OTHER'})
  assert.doesNotMatch(render().text,/SECRET|OTHER|Remove Coordinator/)
  assert.match(render().text,/release checklist/)
  assert.equal(render().find('button').filter(n => n.text === 'Remove').length,1)
  for (const label of ['Create group','Add member','Remove M13 member','Pause']) await render().click(label)
  const body = {value:'hello'}
  await render().find('form')[0].props.onSubmit({preventDefault(){},currentTarget:{elements:{body}}})
  assert.equal(body.value,'')
  assert.deepEqual(calls,[{type:'create'},{type:'add',groupId:'Atlas'},{type:'remove',groupId:'Atlas',sessionId:'m'},
    {type:'pause',groupId:'Atlas'},{type:'send',body:'hello',groupId:'Atlas'}])
  port.ownerCommand = async () => { throw Error('SECRET') }
  await render().click('Pause')
  assert.match(render().text,/unavailable/)
  assert.doesNotMatch(render().text,/SECRET/)
})

test('paused, rebind, delete confirmation and inaccessible groups', async () => {
  const {calls,render} = setup()
  render().click('North · Paused')
  assert.doesNotMatch(render().text,/Send publicly|Add member/)
  await render().click('Resume')
  render().click('Studio · Awaiting administrator')
  assert.match(render().text,/suspended/)
  render().click('Create and bind a new administrator')
  assert.match(render().text,/cannot be promoted/)
  render().click('Confirm')
  await new Promise(resolve => setImmediate(resolve))
  render().click('Delete group')
  assert.match(render().text,/keeping sessions/)
  render().click('Cancel')
  render().click('Delete group')
  render().click('Confirm')
  assert.deepEqual(calls,[{type:'resume',groupId:'North'},{type:'rebind',groupId:'Studio'},{type:'delete',groupId:'Studio'}])
  render().click('Archive · Deleted')
  assert.match(render().text,/Cleanup pending/)
  render().click('Delta · Unknown')
  assert.match(render().text,/Directory unreachable/)
  assert.doesNotMatch(render().text,/Coordinator|Send publicly|Delete group/)
})

test('loading, error, localized empty and narrow disclosure', () => {
  const {render,update} = setup()
  const toggle = () => render().find('button').find(n => n.text === 'Members').props['aria-expanded']
  assert.equal(toggle(),false)
  render().click('Members')
  assert.equal(toggle(),true)
  update({status:'loading'})
  assert.match(render().text,/Loading/)
  update({status:'error'})
  assert.match(render().text,/unavailable/)
  update({status:'ready',locale:'zh-CN',panel:{empty:'no_groups'},directory:[],panes:[],rooms:[]})
  assert.match(render().text,/还没有群组/)
  assert.match(render().text,/暂无关联会话/)
})

test('Host newest canonical ordinary member only, no local fallback', () => {
  const {render,calls,view,update} = setup()
  const canonical = {executionHostId:'local',directoryId:'a'}
  const member = view.panes[0].groups[0].identity
  const candidates = [member,member,{...member,role:'admin'},view.directory[1].target.groups[0].identity,
    view.directory[2].target.groups[0].identity,{...view.directory[1].target.groups[0].identity,reason:'removed'},member]
    .map((identity,i) => ({sessionId:i === 1 ? 'm' : 's'+i,identity,createdAtMs:i,
      location:i === 6 ? {...canonical,directoryId:'other'} : canonical}))
  const selection = view.panel.groups[0].defaultView
  const input = {groupId:'Atlas',canonical,candidates,selection}
  assert.ok(is('DefaultSelection',input))
  render().click('Atlas · Active')
  render().click('M13 member')
  assert.deepEqual(calls,[['navigate','m','Atlas'],['navigate','m','Atlas']])
  render().click('Harbor · Active')
  assert.match(render().text,/No eligible ordinary member/)
  for (const row of candidates.filter(c => c.sessionId !== 'm')) {
    assert.equal(is('DefaultSelection',{...input,selection:{...selection,sessionId:row.sessionId}}),false)
  }
  for (const {identity} of candidates.slice(2,6)) {
    update({...view,panes:[{visible:true,sessionId:'m',groups:[{groupId:'Atlas',identity}]}]})
    render().click('Atlas · Active')
    assert.match(render().text,/Unverified/)
  }
  assert.equal(calls.length,2)
})

for (const [session,icon,outcome] of [['m','lit','Member'],['n','unlit','Not a member'],['u','unknown','Unknown']]) {
  test(icon+' multi-group confirmation, cancel, selection, view-only navigation', () => {
    const {render,calls,view} = setup()
    const before = structuredClone(view)
    const row = () => render(leading,session)
    const open = () => {
      const button = row().find('button')[0]
      assert.equal(button.props['data-icon'],icon)
      assert.match(button.props.title,/2$/)
      let stopped = false
      button.props.onClick({stopPropagation(){ stopped = true }})
      assert.ok(stopped)
    }
    open()
    assert.match(row().text,/M13 /)
    assert.match(row().text,new RegExp('Atlas · '+outcome))
    assert.match(row().text,/Harbor · Not a member/)
    assert.match(row().text,/no rights/)
    row().click('Cancel')
    assert.equal(row().find('dialog').length,0)
    assert.deepEqual(calls,[])
    open()
    row().find('select')[0].props.onChange({target:{value:'Harbor'}})
    row().click('Confirm')
    assert.deepEqual(calls,[['navigate',session,'Harbor']])
    assert.deepEqual(view,before)
  })
}

test('invalidation blocks old callbacks and removes stale content', () => {
  const {render,calls,update,view} = setup()
  render(leading).find('button')[0].props.onClick({stopPropagation(){}})
  const confirm = render(leading).find('button').find(n => n.text === 'Confirm')
  const oldHeader = render(header)
  const oldPanel = render()
  update({...view,panes:[],directory:[]})
  confirm.props.onClick()
  oldHeader.click('Groups')
  oldPanel.click('Add member')
  oldPanel.click('Atlas · Active')
  assert.deepEqual(calls,[])
  assert.equal(render(header).text,'')
  assert.equal(render(leading).text,'')
  assert.match(render(pane).text,/no longer verified/)
  assert.deepEqual(calls,[['close','m']])
})

test('caller pane, admin, pending, negative identities, no roster or owner data', () => {
  const {render,calls,update,view} = setup()
  render(header).click('Groups')
  assert.deepEqual(calls,[['dshGroups','m']])
  view.panes[0].other = 'SECRET'
  const own = render(pane)
  assert.match(own.text,/Atlas · Member · Active/)
  assert.doesNotMatch(own.text,/SECRET|Coordinator|release|Harbor|Remove|Delete/)
  assert.equal(own.find('button').length,0)
  for (const id of ['n','u','missing']) {
    assert.equal(render(header,id).text,'')
    assert.doesNotMatch(render(pane,id).text,/Atlas|Coordinator/)
    assert.deepEqual(calls.at(-1),['close',id])
  }
  for (const [role,state,evidence,show] of [
    ['member','paused','file_and_host_verified',true],['admin','active','file_and_host_verified',true],
    ['member','pending_rebind','file_and_host_verified',true],['admin','pending_rebind','file_and_host_verified',false],
    ['member','active','file_only',false],['member','deleted','file_and_host_verified',false],
    ['unknown','unknown','unknown',false],['none','active','file_only',false],
  ]) {
    update({...view,panes:[{sessionId:'m',visible:true,groups:[{groupId:'Atlas',identity:{role,state,evidence}}]}]})
    assert.equal(!!render(header).text,show)
    assert.equal(render(pane).text.includes('Atlas'),show)
  }
})

test('verified admin lights discovery but never supplies an ordinary default', () => {
  const view = fixture(ids,'zh')
  view.panes[0].groups[0].identity.role = 'admin'
  const dto = view.directory[0]
  dto.target.groups[1].identity = view.directory[2].target.groups[0].identity
  assert.ok(is('SwitchConfirmation',dto))
  const {render,calls} = setup(view)
  assert.equal(render(leading).find('button')[0].props['data-icon'],'lit')
  assert.match(render(pane).text,/管理员/)
  render().click('Atlas · 运行中')
  assert.deepEqual(calls,[])
  assert.match(render().text,/待验证/)
})

test('explicitly invalid confirmations, missing mappings and stale destructive actions', () => {
  const {render,view,update,calls} = setup()
  const dto = view.directory[0]
  for (const change of [{grantsMembership:true},{requiresConfirmation:false},{viewOnly:false},{selectedGroupId:'absent'}]) {
    update({...view,directory:[{...dto,...change}]})
    assert.equal(render(leading).text,'')
  }
  assert.equal(render(leading,'missing').text,'')
  render().click('Delete group')
  const old = render()
  update({status:'loading'})
  old.click('Confirm')
  assert.deepEqual(calls,[])
  assert.equal(render().find('dialog').length,0)
})

test('unverified and conflict reasons, completed cleanup and management access', () => {
  const {render,view} = setup()
  view.panel.groups.push({groupId:'West',state:'conflict',reason:'binding_mismatch'},
    {groupId:'East',state:'unverified',reason:'missing_key'})
  view.panel.groups[4].cleanup = 'complete'
  for (const [label,reason] of [['West · Conflict',/Binding mismatch/],['East · Unverified',/Missing key/],
    ['Archive · Deleted',/Cleanup complete/]]) {
    render().click(label)
    assert.match(render().text,reason)
    assert.equal(render().find('form').length,0)
    assert.equal(render().find('aside').length,0)
  }
  render().click('Room and management · Harbor')
  assert.match(render().text,/No public messages/)
  assert.match(render().text,/Add member/)
})

test('structured mentions stay pinned, private mode requires one endpoint, and failures retain drafts', async () => {
  const {view,render,calls,port,update} = setup()
  view.sessions = []
  view.revisions = {Atlas:1}
  const choose = value => render().find('input').find(n=>n.props.value===value).props.onChange({target:{checked:true}})
  const submit = async value => {
    const body = {value}
    await render().find('form')[0].props.onSubmit({preventDefault(){},currentTarget:{elements:{body}}})
    return body.value
  }
  assert.equal(await submit('@all review'),'@all review')
  assert.match(render().text,/member picker/)
  assert.equal(calls.length,0)
  choose('m')
  choose('admin')
  assert.equal(await submit('both'),'')
  assert.deepEqual(calls.pop(),{type:'send',groupId:'Atlas',body:'both',mentions:['m','admin']})
  update({...view,revisions:{Atlas:2}})
  assert.match(render().text,/Recipients changed/)
  assert.equal(await submit('still here'),'still here')
  render().click('Clear recipients')
  render().click('Private message')
  assert.equal(await submit('private'),'private')
  assert.equal(calls.length,0)
  choose('admin')
  choose('m')
  await submit('only one')
  assert.deepEqual(calls.pop(),{type:'send',groupId:'Atlas',body:'only one',privateTo:'m'})
  port.ownerCommand = async () => { throw Error('hidden') }
  assert.equal(await submit('keep'),'keep')
  assert.doesNotMatch(render().text,/hidden/)
})

test('owner private thread is on demand, scoped to group, absent from article and session pane', async () => {
  const {view,render,port} = setup()
  view.sessions = []
  view.revisions = {Atlas:1}
  const threads = [{sessionId:'m',messageId:'p',body:'restricted',replies:[{messageId:'r',body:'response'}]}]
  port.ownerCommand = async () => ({groupId:'Harbor',threads})
  await render().click('Private threads')
  assert.doesNotMatch(render().text,/restricted/)
  port.ownerCommand = async () => ({groupId:'Atlas',threads})
  await render().click('Private threads')
  assert.match(render().text,/restricted.*response/)
  assert.doesNotMatch(render().find('article')[0].text,/restricted|response/)
  assert.doesNotMatch(render(pane).text,/restricted|response/)
  render().click('Close')
  assert.doesNotMatch(render().text,/restricted|response/)
})
