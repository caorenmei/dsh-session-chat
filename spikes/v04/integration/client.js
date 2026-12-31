// The runner prepends a literal fixture ID inside an IIFE. No identity or access decisions.
window.__ModuleLoader__.load({ id: 'dsh-m13-probe', factory(require) {
  const { createElement: h } = require('react')
  const id = 'dsh-m13-probe'
  const kind = 'm13Groups'
  const header = 'conversation.session.header.utilities'
  const pane = 'sidebar.right.pane.tab'
  const eligible = sessionId => !!sessionId && sessionId === fixtureMember
  console.info('M13 factory')
  return {
    inject: ['slots', 'sidebarRight', 'sidebarRightTabs'],
    apply(ctx) {
      ctx.effect(() => ctx.sidebarRightTabs.register({ id, kind, title: () => 'M13 Groups' }))
      ctx.slots.inject(pane, () => {
        const dispose = ctx.slots.register({ name: pane, key: id }, ({ sessionId }) =>
          eligible(sessionId) ? h('div', null, 'M13 fixture group · ' + sessionId) : null)
        console.info('M13 pane registered')
        return dispose
      })
      ctx.slots.inject(header, () => {
        const dispose = ctx.slots.register({ name: header, id, order: -4 }, ({ sessionId }) =>
          eligible(sessionId) ? h('button', { type: 'button', onClick() {
            ctx.sidebarRight.openTab(kind, { params: { sessionId } })
            console.info('M13 open ' + sessionId)
          } }, 'M13 Groups') : null)
        console.info('M13 header registered')
        return dispose
      })
      console.info('M13 applied')
    }
  }
} })
