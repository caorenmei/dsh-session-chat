export function fixture(ids,locale = 'en') {
  const identity = { role:'member',state:'active',evidence:'file_and_host_verified' }
  const none = { role:'none',state:'active',reason:'no_binding',evidence:'file_only' }
  const unknown = { role:'unknown',state:'unknown',reason:'unreachable',evidence:'unknown' }
  const empty = { view:'room',empty:'no_eligible_member' }
  const group = (groupId,state,defaultView = empty) =>
    ({ groupId,state,defaultView,roomAvailable:true,managementAvailable:true })
  const directory = Object.entries(ids).map(([name,sessionId]) => ({
    targetName:'M13 '+name, selectedGroupId:'Atlas',viewOnly:true, grantsMembership:false,requiresConfirmation:true,
    target:{sessionId,icon:{member:'lit',nonmember:'unlit',unknown:'unknown'}[name],
      groups:[{groupId:'Atlas',identity:({member:identity,nonmember:none,unknown})[name]},
        {groupId:'Harbor',identity:none}]}
  }))
  return { status:'ready', locale, directory,
    panel:{groups:[group('Atlas','active',{view:'ordinary_member',sessionId:ids.member}),
      group('Harbor','active'),group('North','paused'),group('Studio','pending_rebind'),
      {groupId:'Archive',state:'deleted',cleanup:'pending'},
      {groupId:'Delta',state:'unknown',reason:'unreachable'}]},
    rooms:['Atlas','Harbor','North','Studio'].map(groupId => ({groupId,
      members:[...groupId === 'Studio' ? [] : [{name:'Coordinator',role:'admin',sessionId:'admin'}],
        ...groupId === 'Atlas' ? [{name:'M13 member',role:'member',sessionId:ids.member}] : []],
      messages:groupId === 'Atlas' ? [{groupId,messageId:'m1',visibility:'public',sender:{kind:'owner'},
        mentions:[],body:'Please review the release checklist.'}] : []})),
    panes:[{sessionId:ids.member,visible:true,groups:[{groupId:'Atlas',identity}]},
      {sessionId:ids.nonmember,visible:false,closePage:true,reason:'no_binding'},
      {sessionId:ids.unknown,visible:false,closePage:true,reason:'unverified'}] }
}
